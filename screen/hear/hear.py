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
AFTER_ERROR_S = 60
# A microphone hearing nothing this long: the song is over
QUIET_S = 20
# The CD player sends pure silence while it is paused, stopped or between two tracks
CD_SILENT_DB = -80.0
CD_BREAK_S = 0.7
# A silence this near the end of a song (or in its last fifth, when it is short) is the gap before the next one
NEAR_END_S = 10
# On a disc whose songs run into each other, the next one shows this long after the end the sleeve tells
RUN_ON_S = 3
# After a silence this long the disc may be another one
SAME_DISC_S = 10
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


def tell_meter(heard, keys):
    body = json.dumps({'heard': heard, 'keys': keys}).encode()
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


def decibels(chunk):
    peak = audioop.max(chunk, 2)
    return max(FLOOR_DB, 20 * math.log10(peak / 32768.0)) if peak else FLOOR_DB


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
        if again or heard != self.told:
            self.told = heard
            self.told_at = time.time()
            tell_meter(heard, self.keys)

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
            self.next_try = time.time() + AFTER_ERROR_S
        elif found and found.get('offsetS') is not None:
            self.name(found, ended_at)
            self.misses = 0
            self.is_new = False
            # longer than its sleeve tells: the next one may start any time
            self.next_try = time.time() + (AFTER_NONE_S if self.outlasts else AFTER_MATCH_S)
        else:
            self.misses += 1
            # on a CD, another song after a break, or one that ran on from the last: not the one shown. The disc's order
            # still holds for a song Shazam does not know
            if self.is_cd and (self.is_new or self.misses > 1) and not (self.song or {}).get('isGuess'):
                self.song = None
            self.next_try = time.time() + AFTER_NONE_S

    def name(self, found, ended_at):
        """Shazam knows the song: the one shown goes on, its place put right, or this one shows instead."""
        song = self.song
        disc = self.collection.disc_of(found) if self.is_cd else None
        place = found['offsetS'] + OFFSET_TO_END_S
        if song and cds.is_same(found, disc, song):
            if song.get('isGuess'):
                print('Heard %s: right' % found['title'], flush=True)
                self.starts_over = False
            if cds.has_same_times(found, song):
                # told apart, so lyrics put in step by hand can stay as they are
                correction = place - self.position(ended_at)
                song = dict(song, positionS=song['positionS'] + correction,
                            correctedS=song.get('correctedS', 0.0) + correction)
            self.song = dict(song, isGuess=False)
            length = cds.length_of(song)
            self.outlasts = bool(length) and self.position(ended_at) > length
            return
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
        self.song = dict(found, positionS=place, heardAt=heard_at, since=heard_at, correctedS=0.0, disc=disc)
        self.outlasts = False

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
        length = cds.length_of(self.song)
        if level > CD_SILENT_DB:
            silent_s = now - self.last_sound
            self.last_sound = now
            if self.is_playing:
                if length and not self.outlasts and self.position(now) > length + RUN_ON_S:
                    # only once: the disc's last song has none after it
                    self.outlasts = not self.show_next(now, self.position(now) - length)
            else:
                if self.song and silent_s > SAME_DISC_S:
                    # shown still, but gone if Shazam does not know what plays
                    self.song = dict(self.song, isGuess=False)
                self.is_playing = True
                self.resumed_at = now
                self.move_song(now, is_resuming=True)
                self.starts_over = False
                self.listen_again()
        elif self.is_playing and now - self.last_sound > CD_BREAK_S:
            is_over = length and self.position(self.last_sound) > length - min(NEAR_END_S, length / 5.0)
            self.is_playing = False
            if not (is_over and self.show_next(self.last_sound)):
                self.move_song(self.last_sound, is_resuming=False)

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
            sides = decibels(audioop.tomono(chunk, 2, 1, 0)), decibels(audioop.tomono(chunk, 2, 0, 1))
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

    def check(self):
        """Every 2 seconds: whether to listen, and the keys pressed from HK. True when the sound is worth hearing."""
        state = meter_state()
        keys = state.get('keys')
        if self.keys is not None and keys is not None and keys != self.keys:
            if 'stop' == state.get('key'):
                self.starts_over = True
            elif state.get('key') in ('next', 'previous', 'recheck'):
                self.song = state.get('guess')
                self.outlasts = False
                self.listen_again()
                if self.song and self.is_playing and self.resumed_at * 1000 > self.song['heardAt']:
                    # it plays already
                    self.song['heardAt'] = int(self.resumed_at * 1000)
                elif self.song:
                    self.starts_over = True
        if keys is not None:
            self.keys = keys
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
