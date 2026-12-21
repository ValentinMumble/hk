#!/usr/bin/env python3
"""
Names the song a USB microphone hears (a CD player through the speakers, say) for HK on the Pi's screen: while nothing
plays on Spotify or on the Pi, it listens, sends 8 seconds of sound to hk.vumble.dev/api/heard (Shazam), and gives the
song to the meter service, which the screen asks. Its levels go to the L and R bars too. Python 3.7, nothing to install.
"""
import audioop
import collections
import io
import json
import math
import re
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
import wave

HEARD_URL = 'https://hk.vumble.dev/api/heard'
METER = 'http://127.0.0.1:8097'
METER_LEVELS = ('127.0.0.1', 8097)
AGENT_ENV = '/home/volumio/hk-agent/.env'

RATE = 16000
STEP_S = 0.04
STEP_BYTES = int(RATE * STEP_S) * 2
PIECE_S = 8
# Shazam's offset is where the song stands this far into the piece sent: the song is this much further at its end
OFFSET_TO_END_S = PIECE_S - 3.9
# Louder than this (dB under full scale) counts as sound; a piece is sent once most of it is sound
SOUND_DB = -48.0
SOUND_SHARE = 0.75
# Again after a match (to follow the song or see it changed), after none, and after a failed call
AFTER_MATCH_S = 30
AFTER_NONE_S = 10
AFTER_ERROR_S = 60
# Quiet this long: the song is over
QUIET_S = 20
FLOOR_DB = -60.0


def owner_key():
    with open(AGENT_ENV) as env:
        for line in env:
            if line.startswith('AGENT_TOKEN='):
                return line.split('=', 1)[1].strip()
    raise SystemExit('No AGENT_TOKEN in ' + AGENT_ENV)


def microphone():
    """The first USB sound card that records, as an ALSA device, or None."""
    listing = subprocess.run(['arecord', '-l'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout.decode()
    for line in listing.splitlines():
        found = re.match(r'card (\d+): .*USB.*, device (\d+):', line)
        if found:
            return 'plughw:%s,%s' % found.groups()
    return None


def meter_state():
    """Whether the page says a song plays (Spotify, anywhere) or the Pi plays something itself."""
    try:
        with urllib.request.urlopen(METER + '/state', timeout=3) as response:
            return json.loads(response.read())
    except (OSError, ValueError):
        return {'playing': False, 'piPlays': False}


def tell_meter(song):
    request = urllib.request.Request(METER + '/heard', data=json.dumps(song).encode(), method='POST')
    try:
        urllib.request.urlopen(request, timeout=3).close()
    except OSError:
        pass


def wav_of(sound):
    data = io.BytesIO()
    with wave.open(data, 'wb') as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(RATE)
        writer.writeframes(sound)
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
        self.pieces = collections.deque(maxlen=int(PIECE_S / STEP_S))
        self.levels = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.song = None
        self.last_sound = 0.0
        self.next_try = 0.0
        self.asking = False

    def stop(self):
        if self.recorder:
            self.recorder.kill()
            self.recorder.wait()
            self.recorder = None
        self.pieces.clear()

    def start(self, device):
        self.recorder = subprocess.Popen(
            ['arecord', '-q', '-D', device, '-f', 'S16_LE', '-r', str(RATE), '-c', '1', '-t', 'raw'],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def forget(self):
        if self.song:
            self.song = None
            tell_meter(None)

    def ask(self, sound, ended_at):
        try:
            found = ask_shazam(self.key, sound)
        except (OSError, ValueError) as error:
            print('Shazam call failed: %s' % error, flush=True)
            self.next_try = time.time() + AFTER_ERROR_S
            self.asking = False
            return
        if found and found.get('offsetS') is not None:
            found['positionS'] = found['offsetS'] + OFFSET_TO_END_S
            found['heardAt'] = int(ended_at * 1000)
            if not self.song or self.song.get('key') != found.get('key'):
                print('Heard %s, %s' % (found.get('title'), found.get('artist')), flush=True)
            self.song = found
            tell_meter(found)
            self.next_try = time.time() + AFTER_MATCH_S
        else:
            self.next_try = time.time() + AFTER_NONE_S
        self.asking = False

    def hear(self, chunk):
        """One step of sound: its level to the bars, and a piece to Shazam when it is time."""
        level = decibels(chunk)
        # marked as the microphone's, so the meter does not take it for the Pi playing
        self.levels.sendto(('mic %.1f %.1f' % (level, level)).encode(), METER_LEVELS)
        now = time.time()
        self.pieces.append((chunk, level > SOUND_DB))
        if level > SOUND_DB:
            self.last_sound = now
        if now - self.last_sound > QUIET_S:
            self.forget()
        full = len(self.pieces) == self.pieces.maxlen
        loud = sum(1 for _, is_sound in self.pieces if is_sound) >= SOUND_SHARE * len(self.pieces)
        if full and loud and not self.asking and now >= self.next_try:
            self.asking = True
            sound = b''.join(chunk for chunk, _ in self.pieces)
            threading.Thread(target=self.ask, args=(sound, now), daemon=True).start()

    def run(self):
        checked = 0.0
        device = None
        while True:
            now = time.time()
            if now - checked > 2 or not self.recorder:
                checked = now
                state = meter_state()
                busy = state.get('playing') or state.get('piPlays')
                if busy or not device:
                    self.stop()
                    self.forget()
                    device = microphone()
                    if not device:
                        time.sleep(30)
                        continue
                    if busy:
                        time.sleep(2)
                        continue
                if not self.recorder:
                    self.start(device)
            chunk = self.recorder.stdout.read(STEP_BYTES)
            if len(chunk) < STEP_BYTES:
                # the microphone was unplugged, or arecord stopped
                self.stop()
                device = None
                time.sleep(2)
                continue
            self.hear(chunk)


if __name__ == '__main__':
    Listener(owner_key()).run()
