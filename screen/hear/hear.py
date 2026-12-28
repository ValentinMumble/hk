#!/usr/bin/env python3
"""
Names the song on a teenage engineering EP/BC-1 CD player plugged into the Pi (its USB port gives its sound, but not
what it plays), or the one a USB microphone hears while nothing plays on Spotify or on the Pi. It sends 8 seconds of
sound to hk.vumble.dev/api/heard (Shazam) and gives the song to the meter service, which the screen and the agent ask.
Its levels go to the L and R bars too. Python 3.7, nothing to install.
"""
import audioop
import collections
import io
import json
import math
import os
import queue
import re
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
import wave

import cds

HEARD_URL = 'https://hk.vumble.dev/api/heard'
METER = 'http://127.0.0.1:8097'
METER_LEVELS = ('127.0.0.1', 8097)
AGENT_ENV = '/home/volumio/hk-agent/.env'
CD_CARD = 'BC1'
# the player's sound, shared with the hk_cd plugin, which plays it
CD_DEVICE = 'plug:hkCd'
CD_SHARED = '/home/volumio/hk-screen/cd.conf'
# the track lists of the owner's CDs, if any (fetch_cds.py)
CDS = '/home/volumio/hk-screen/cds.json'

RATE = 16000
CHANNELS = 2
STEP_S = 0.04
STEP_BYTES = int(RATE * STEP_S) * 2 * CHANNELS
PIECE_S = 8
# Shazam's offset is where the song stands this far into the piece sent: the song is this much further at its end
OFFSET_TO_END_S = PIECE_S - 3.9
# Louder than this (dB under full scale) counts as sound; a piece is sent once most of it is sound. The CD player's sound
# has no room noise, so its quiet music counts too
MIC_SOUND_DB = -48.0
CD_SOUND_DB = -65.0
SOUND_SHARE = 0.75
# Again after a match (to follow the song or see it changed), after none, and after a failed call
AFTER_MATCH_S = 30
AFTER_NONE_S = 10
AFTER_ERROR_S = 10
# Failed this many times in a row, Shazam is out of reach: less often
MOST_ERRORS = 3
AFTER_ERRORS_S = 60
# A microphone hearing nothing this long: the song is over
QUIET_S = 20
# The CD player sends pure silence while it is paused, stopped or between two tracks
CD_SILENT_DB = -80.0
CD_BREAK_S = 0.7
# Between two songs it may be shorter (0.44 s seen): the first one has faded out then, its last steps under this level
CD_GAP_S = 0.3
FADED_DB = -40.0
FADED_STEPS = 5
# Its own next and previous keys cut the song short, and the other one starts within this (0.8 to 1.4 s seen)
CD_KEY_S = 2
# Cut short for longer than this, it was paused on the player, and the same song goes on
CD_PAUSE_S = 4
# A silence this near the end of a song (or in its last fifth, when it is short) is the gap before the next one; once it
# has faded out, a little further too (or in its last half): the sleeve and Shazam may both be off
NEAR_END_S = 10
FADED_NEAR_END_S = 40
# On a disc whose songs run into each other, the next one shows this long after the end the sleeve tells
RUN_ON_S = 3
# After a silence this long the disc may be another one, unless it was paused from HK
SAME_DISC_S = 10
# A key pressed on HK is known this long after at most
KEY_KNOWN_S = 4
# On a disc that is known, Shazam may name a song of none of the owner's: a sample in it, or a mistake (three different
# ones seen in a song), unless it is the same one again and again. Even so on a disc that has told a song right before
# Shazam named it: only a break as long as changing it takes ends that one
MOST_STRAYS = 2
# A CD stopped this long is left: Spotify's player comes back
CD_LEFT_S = 600
# Told again this often, for a meter service that restarted
TELL_EVERY_S = 10
FLOOR_DB = -90.0


def owner_key():
    with open(AGENT_ENV) as env:
        for line in env:
            if line.startswith('AGENT_TOKEN='):
                return line.split('=', 1)[1].strip()
    raise SystemExit('No AGENT_TOKEN in ' + AGENT_ENV)


def find_source():
    """The CD player if it is plugged in, else the first USB sound card that records: (ALSA device, is it the CD player)."""
    listing = subprocess.run(['arecord', '-l'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout.decode()
    # "card 5: BC1 [BC-1], device 0: USB Audio [USB Audio]"
    cards = re.findall(r'^card (\d+): (\S+) \[.*\], device (\d+): USB', listing, re.MULTILINE)
    for card, name, device in sorted(cards, key=lambda found: CD_CARD != found[1]):
        return (CD_DEVICE, True) if CD_CARD == name else ('plughw:%s,%s' % (card, device), False)
    return None, False


def meter_state():
    """Whether the page says a song plays (Spotify, anywhere), the Pi plays something itself, and the last key pressed."""
    try:
        with urllib.request.urlopen(METER + '/state', timeout=3) as response:
            return json.loads(response.read())
    except (OSError, ValueError):
        return {}


def tell_meter(heard, keys, spot):
    body = json.dumps({'heard': heard, 'keys': keys, 'spot': spot}).encode()
    try:
        urllib.request.urlopen(urllib.request.Request(METER + '/heard', data=body, method='POST'), timeout=3).close()
    except OSError:
        pass


def wav_of(sound):
    data = io.BytesIO()
    with wave.open(data, 'wb') as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(RATE)
        writer.writeframes(audioop.tomono(sound, 2, 0.5, 0.5))
    return data.getvalue()


def ask_shazam(key, sound):
    request = urllib.request.Request(HEARD_URL, data=wav_of(sound), method='POST', headers={
        'authorization': 'Bearer ' + key, 'content-type': 'audio/wav'})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read()).get('song')


def in_decibels(loudness):
    return max(FLOOR_DB, 20 * math.log10(loudness / 32768.0)) if loudness else FLOOR_DB


def decibels(chunk):
    """The loudest sample: tells sound from silence."""
    return in_decibels(audioop.max(chunk, 2))


class Listener:
    def __init__(self, key):
        self.key = key
        self.recorder = None
        self.is_cd = False
        self.pieces = collections.deque(maxlen=int(PIECE_S / STEP_S))
        self.levels = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.answers = queue.Queue()
        self.keys = None
        self.told_at = 0.0
        self.sends_levels = True
        self.collection = cds.Collection([])
        self.forget()

    def forget(self):
        """Nothing heard: as at the start."""
        self.song = None
        self.is_playing = False
        self.last_sound = 0.0
        self.starts_over = False
        self.resumed_at = 0.0
        self.outlasts = False
        self.errors = 0
        self.has_been_silent = False
        self.levels_before = collections.deque(maxlen=FADED_STEPS)
        self.has_faded = False
        # already, as its last one ended
        self.is_next_shown = False
        self.was_paused_here = False
        self.key_at = 0.0
        # the disc is the one known; it has told a song right; its owner picked it on HK; only its songs' lengths tell it
        self.is_same_disc = False
        self.is_sure = False
        self.is_picked = False
        self.is_by_length = False
        # paused or stopped from HK
        self.is_paused_here = False
        self.stray = None
        self.strays = 0
        # which song of the disc plays, counted; and how many started since the keys were last read
        self.spot = None
        self.starts = 0
        self.told = None
        self.listen_again()

    def listen_again(self):
        """Another song may play: an answer still on its way is about the last one."""
        self.pieces.clear()
        self.turn = getattr(self, 'turn', 0) + 1
        self.asking = False
        self.next_try = 0.0
        self.misses = 0
        self.is_new = True

    def heard(self):
        """What the page shows: None, or whether it plays, and its song once known."""
        if self.is_cd:
            if time.time() - self.last_sound > CD_LEFT_S:
                return None
        elif not self.song:
            return None
        return {'isCd': self.is_cd, 'isPlaying': self.is_playing or not self.is_cd, 'song': self.song,
                'isUnknown': not self.song and self.misses > 0}

    def tell(self, again=False):
        heard = self.heard()
        told = heard, self.spot and dict(self.spot)
        if again or told != self.told:
            self.told = told
            self.told_at = time.time()
            tell_meter(heard, self.keys, self.spot)

    def stop(self):
        if self.recorder:
            # not killed: the last reader of a shared sound puts it away
            self.recorder.terminate()
            self.recorder.wait()
            self.recorder = None

    def start(self, device):
        self.collection = cds.Collection(cds.load(CDS) if self.is_cd else [])
        self.recorder = subprocess.Popen(
            ['arecord', '-q', '-D', device, '-f', 'S16_LE', '-r', str(RATE), '-c', str(CHANNELS), '-t', 'raw'],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env=dict(os.environ, ALSA_CONFIG_PATH='/usr/share/alsa/alsa.conf:' + CD_SHARED))

    def ask(self, sound, ended_at, turn):
        try:
            self.answers.put((turn, ended_at, ask_shazam(self.key, sound), None))
        except (OSError, ValueError) as error:
            self.answers.put((turn, ended_at, None, error))

    def take(self, turn, ended_at, found, error):
        """An answer from Shazam."""
        if turn != self.turn:
            return
        self.asking = False
        if error:
            print('Shazam call failed: %s' % error, flush=True)
            self.errors += 1
            self.next_try = time.time() + (AFTER_ERRORS_S if self.errors >= MOST_ERRORS else AFTER_ERROR_S)
            return
        self.errors = 0
        if found and found.get('offsetS') is not None and self.name(found, ended_at):
            self.misses = 0
            self.strays = 0
            self.is_new = False
            # longer than its sleeve tells: the next one may start any time
            self.next_try = time.time() + (AFTER_NONE_S if self.outlasts else AFTER_MATCH_S)
        else:
            self.misses += 1
            if self.is_cd and self.song and not self.song.get('isGuess'):
                self.doubt()
            self.next_try = time.time() + AFTER_NONE_S

    def doubt(self):
        """
        Shazam knew the song shown, and not this one. After a break it is another: the disc's next one, as a key of the
        player goes there most of the time. Without a break, it may have run on from the last, when nothing tells its end.
        The disc's order still holds for a song Shazam never knew.
        """
        if self.is_new and not self.was_paused_here:
            disc = self.song['disc'] if self.is_same_disc else None
            self.song = disc and cds.guess(disc, disc['at'] + 1, self.resumed_at)
        elif self.misses > 1 and not cds.length_of(self.song):
            self.song = None

    def name(self, found, ended_at):
        """
        Shazam knows the song: the one shown goes on, its place put right, or this one shows instead. False when it cannot
        be this one.
        """
        song = self.song
        disc = self.collection.disc_of(found, cds.disc_in(song)) if self.is_cd else None
        is_known = cds.disc_in(song) and self.is_same_disc and not self.is_by_length
        if is_known and not disc and not cds.is_same(found, disc, song):
            title = cds.title_key(found)
            self.strays = self.strays + 1 if title == self.stray else 1
            self.stray = title
            print('Not on the disc: %s, %s' % (found['title'], found['artist']), flush=True)
            if self.is_picked or self.is_sure or self.strays <= MOST_STRAYS:
                return False
        place = found['offsetS'] + OFFSET_TO_END_S
        if song and cds.is_same(found, disc, song):
            if song.get('isGuess'):
                print('Heard %s: right' % found['title'], flush=True)
                self.is_sure = self.is_sure or cds.is_titled(found, song)
                self.starts_over = False
            if cds.has_same_times(found, song):
                # told apart, so lyrics put in step by hand can stay as they are
                correction = place - self.position(ended_at)
                song = dict(song, positionS=song['positionS'] + correction,
                            correctedS=song.get('correctedS', 0.0) + correction)
            self.song = dict(song, isGuess=False)
            length = cds.length_of(song)
            self.outlasts = bool(length) and self.position(ended_at) > length
            self.is_same_disc = True
            self.is_by_length = False
            if self.spot and not cds.disc_in(song):
                # named twice: a disc of none of the owner's
                self.spot['isElsewhere'] = True
            return True
        where = ''
        if disc:
            track = disc['tracks'][disc['at']]
            where = ', track %d of %s' % (disc['at'] + 1, disc['title'])
            # another take of the song that just started: counted from there
            if song and self.is_new and not cds.has_same_times(found, track):
                place = ended_at - self.resumed_at
        print('Heard %s, %s%s' % (found['title'], found['artist'], where), flush=True)
        if disc:
            # as on the owner's own copy
            found.update(title=track['title'], artist=track['artist'], album=disc['title'],
                         artwork=disc['cover'] or found.get('artwork'))
        heard_at = int(ended_at * 1000)
        left = cds.disc_in(song)
        self.is_sure = self.is_sure and bool(disc and left) and left['tracks'] == disc['tracks']
        self.song = dict(found, positionS=place, heardAt=heard_at, since=heard_at, correctedS=0.0, disc=disc)
        self.outlasts = False
        self.is_same_disc = bool(disc)
        self.is_picked = self.is_by_length = False
        return True

    def position(self, at):
        """Where the song shown is at this time, in seconds: a stopped CD's stands still."""
        since = at - self.song['heardAt'] / 1000.0
        return self.song['positionS'] + (since if self.is_playing or not self.is_cd else min(0, since))

    def show_next(self, now, position=0.0):
        """The disc's next song, before Shazam hears it. False when it is not known."""
        disc = self.song['disc']
        following = cds.guess(disc, disc['at'] + 1, now)
        if not following:
            return False
        print('Next on the disc: %s' % following['title'], flush=True)
        self.song = dict(following, positionS=position)
        self.outlasts = False
        self.listen_again()
        return True

    def move_song(self, now, is_resuming):
        """The song stands still from its pause until it plays again (after a stop, from its start)."""
        if not self.song:
            return
        position = self.song['positionS']
        if not is_resuming:
            position += max(0, now - self.song['heardAt'] / 1000.0)
        elif self.starts_over:
            position = 0
        self.song = dict(self.song, positionS=position, heardAt=int(now * 1000))

    def follow_cd(self, now, level):
        """The CD player pausing, stopping, or going on, perhaps to another track."""
        if level > CD_SILENT_DB:
            silent_s = now - self.last_sound
            if self.is_playing and silent_s > CD_GAP_S and self.has_faded:
                # too short to be seen as a break yet, but the song had ended
                self.pause_cd()
            self.last_sound = now
            self.levels_before.append(level)
            if not self.is_playing:
                self.resume_cd(now, silent_s)
                return
            length = cds.length_of(self.song)
            if length and not self.outlasts and self.position(now) > length + RUN_ON_S:
                # only once: the disc's last song has none after it
                over = self.position(now) - length
                self.outlasts = not self.show_next(now, over)
                if not self.outlasts:
                    # nothing told where one ended and the other began
                    self.spot['isWhole'] = False
                    self.count_to(self.spot['at'] + 1, None, now - over)
            return
        self.has_been_silent = True
        if self.levels_before:
            self.has_faded = max(self.levels_before) < FADED_DB
            self.levels_before.clear()
        if self.is_playing and now - self.last_sound > CD_BREAK_S:
            self.pause_cd()

    def pause_cd(self):
        """The CD is silent: its song has ended, or it was paused, or a key changes it."""
        position = self.song and self.position(self.last_sound)
        self.is_playing = False
        self.spot.update(positionS=self.spot['positionS'] + self.last_sound - self.spot['heardAt'] / 1000.0,
                         heardAt=int(self.last_sound * 1000))
        self.is_next_shown = self.is_over(position) and self.show_next(self.last_sound)
        if not self.is_next_shown:
            self.move_song(self.last_sound, is_resuming=False)

    def is_over(self, position):
        """Whether the song, on a disc that is known, has ended here rather than stopped."""
        if not cds.disc_in(self.song):
            return False
        length = cds.length_of(self.song)
        if not length:
            return self.has_faded
        most = min(FADED_NEAR_END_S, length / 2.0) if self.has_faded else min(NEAR_END_S, length / 5.0)
        return position > length - most

    def resume_cd(self, now, silent_s):
        """The CD sounds again: the same song, the next one, or another disc."""
        self.is_paused_here = self.is_paused_here and silent_s < CD_LEFT_S
        self.strays = 0
        if silent_s > SAME_DISC_S:
            self.is_picked = False
            if not self.is_paused_here:
                self.is_same_disc = self.is_by_length = self.is_sure = False
                self.spot = None
                if self.song:
                    # shown still, but gone if Shazam does not know what plays
                    self.song = dict(self.song, isGuess=False)
        elif silent_s < CD_KEY_S and self.is_cut(now):
            # by a key of the player itself, which does not tell which one: next, most of the time
            self.show_next(now)
        self.count_song(now, silent_s)
        self.is_playing = True
        self.resumed_at = now
        self.move_song(now, is_resuming=True)
        self.starts_over = False
        self.is_next_shown = False
        self.was_paused_here, self.is_paused_here = self.is_paused_here, False
        self.listen_again()

    def is_cut(self, now):
        """Whether the song, on a disc that is known, was cut short by a key that was not pressed on HK."""
        is_from_here = self.is_paused_here or now - self.key_at < KEY_KNOWN_S
        return bool(cds.disc_in(self.song)) and not self.is_next_shown and not self.has_faded and not is_from_here

    def count_song(self, now, silent_s):
        """
        Which song of the disc starts, counted from its first one, and how long the ones before were: this may tell which
        disc it is, before Shazam knows any of its songs, and where the one picked on HK is.
        """
        spot = self.spot
        if not spot:
            # heard from its middle, its length would be wrong
            self.spot = {'at': 0, 'positionS': 0.0, 'heardAt': int(now * 1000), 'lengths': [],
                         'isWhole': self.has_been_silent}
            return
        is_paused = not self.has_faded and silent_s > CD_PAUSE_S and 'nextAt' not in spot
        if self.is_paused_here or is_paused:
            spot.update(positionS=0.0 if self.starts_over else spot['positionS'], heardAt=int(now * 1000))
            return
        # cut short, it was not played to its end
        length = spot['positionS'] + now - spot['heardAt'] / 1000.0 if spot['isWhole'] and self.has_faded else None
        self.count_to(spot.pop('nextAt', spot['at'] + 1), length, now)
        spot['isWhole'] = True
        self.starts += 1
        self.fit_disc(now)

    def count_to(self, at, length, now):
        """The song at this place of the disc starts, after one of this length, None when it is not known."""
        lengths = self.spot['lengths'] + [length] + [None] * at
        self.spot.update(at=at, positionS=0.0, heardAt=int(now * 1000), lengths=lengths[:at])

    def fit_disc(self, now):
        """With no word from Shazam, the one disc whose songs are as long as those that played, if there is one."""
        if self.spot.get('isElsewhere') or self.song and not self.is_by_length:
            return
        found = self.collection.fitting(self.spot['lengths'])
        if self.song and any(disc == self.song['disc']['tracks'] for _, disc in found):
            return
        # the last song's length was right by chance
        self.song = None
        self.is_by_length = self.is_same_disc = 1 == len(found)
        if self.is_by_length:
            disc = cds.disc_at(*found[0], at=self.spot['at'])
            self.song = cds.guess(disc, disc['at'], now)
            print('As long as on %s: %s' % (disc['title'], self.song['title']), flush=True)

    def skip_song(self, steps):
        """A key of HK changes the song: the length of the one it leaves says nothing."""
        spot = self.spot
        if not spot:
            return
        left = spot['at'] - self.starts
        at = max(0, left + steps)
        if self.is_playing and self.starts:
            # it has changed already
            spot.update(at=at, lengths=(spot['lengths'][:max(0, left)] + [None] * at)[:at])
        else:
            spot.update(nextAt=at, isWhole=False)

    def hear(self, chunk):
        """One step of sound: its level to the bars, and a piece to Shazam when it is time."""
        level = decibels(chunk)
        now = time.time()
        if self.is_cd:
            self.follow_cd(now, level)
        elif level > MIC_SOUND_DB:
            self.last_sound = now
        elif self.song and now - self.last_sound > QUIET_S:
            self.forget()
        if self.sends_levels and (self.is_playing or not self.is_cd):
            # the average, as tap.py
            sides = tuple(in_decibels(audioop.rms(audioop.tomono(chunk, 2, *side), 2)) for side in ((1, 0), (0, 1)))
            # marked as heard, so the meter does not take it for the Pi playing
            self.levels.sendto(('mic %.1f %.1f' % sides).encode(), METER_LEVELS)
        self.pieces.append((chunk, level > (CD_SOUND_DB if self.is_cd else MIC_SOUND_DB)))
        full = len(self.pieces) == self.pieces.maxlen
        loud = sum(1 for _, is_sound in self.pieces if is_sound) >= SOUND_SHARE * len(self.pieces)
        if full and loud and not self.asking and now >= self.next_try:
            self.asking = True
            sound = b''.join(piece for piece, _ in self.pieces)
            threading.Thread(target=self.ask, args=(sound, now, self.turn), daemon=True).start()
        while not self.answers.empty():
            self.take(*self.answers.get())
        self.tell()

    def follow_key(self, key, presses, guess, now):
        """A key pressed from HK, how many times, and the song it leads to, when it is known."""
        if 'stop' == key:
            self.starts_over = True
            self.is_paused_here = True
        elif 'play' == key:
            # unless it is the press that starts it again
            has_started = self.is_playing and now - self.resumed_at < KEY_KNOWN_S
            if not has_started and now - self.last_sound < KEY_KNOWN_S:
                self.is_paused_here = True
        elif 'disc' == key and guess:
            print('Picked on HK: %s' % guess['disc']['title'], flush=True)
            if self.is_playing and int(self.resumed_at * 1000) > guess['heardAt']:
                # another song has started since
                guess = cds.guess(guess['disc'], guess['disc']['at'] + 1, self.resumed_at) or guess
            self.song = guess
            self.outlasts = self.is_by_length = self.is_sure = False
            self.is_same_disc = self.is_picked = True
            self.listen_again()
        elif key in ('next', 'previous', 'recheck'):
            self.key_at = now
            left = cds.disc_in(self.song)
            self.song = guess
            self.outlasts = False
            self.listen_again()
            if self.song and self.is_playing and self.resumed_at * 1000 > self.song['heardAt']:
                # it plays already
                self.song['heardAt'] = int(self.resumed_at * 1000)
            elif self.song:
                self.starts_over = True
            if guess and left:
                self.skip_song(guess['disc']['at'] - left['at'])
            elif 'recheck' != key:
                self.skip_song(presses if 'next' == key else -presses)

    def check(self):
        """Every 2 seconds: whether to listen, and the keys pressed from HK. True when the sound is worth hearing."""
        state = meter_state()
        keys = state.get('keys')
        if self.keys is not None and keys is not None and keys != self.keys:
            self.follow_key(state.get('key'), max(1, keys - self.keys), state.get('guess'), time.time())
        if keys is not None:
            self.keys = keys
        self.starts = 0
        is_busy = bool(state.get('playing') or state.get('piPlays'))
        self.sends_levels = not is_busy
        if time.time() - self.told_at > TELL_EVERY_S:
            self.tell(again=True)
        # a microphone would hear Spotify itself; the CD player only sends its own sound
        return self.is_cd or not is_busy

    def run(self):
        checked = 0.0
        while True:
            if time.time() - checked > 2:
                checked = time.time()
                is_wanted = self.check()
                is_cd_new = not self.is_cd and os.path.exists('/proc/asound/' + CD_CARD)
                if self.recorder and (not is_wanted or is_cd_new):
                    self.stop()
                    self.forget()
                if not self.recorder:
                    device, self.is_cd = find_source()
                    if device and (self.is_cd or is_wanted):
                        self.forget()
                        self.start(device)
            if not self.recorder:
                self.tell()
                time.sleep(2)
                continue
            chunk = self.recorder.stdout.read(STEP_BYTES)
            if len(chunk) < STEP_BYTES:
                # unplugged or switched off, or arecord stopped
                self.stop()
                self.is_cd = False
                self.forget()
                self.tell(again=True)
                time.sleep(2)
                continue
            self.hear(chunk)


if __name__ == '__main__':
    Listener(owner_key()).run()
