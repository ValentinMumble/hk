#!/usr/bin/env python3
"""
The levels of the sound the Pi plays, for HK on its screen: takes them from tap.py over UDP and sends them on as server
sent events at http://127.0.0.1:8097/levels ("-12.3 -14.1": left and right in dB, "idle" once nothing plays).
Also keeps the screen on while a song plays anywhere: HK's page asks /screen?playing=1 or 0 as Spotify starts and stops.
hear.py sends the levels it hears the same way, marked "mic", and POSTs what it hears (a CD player's song, or the one a
microphone hears) to /heard, which the page and the agent read; /state tells hear.py whether something plays already.
POST /cd/play (which also pauses), stop, next or previous presses that key of the EP/BC-1 CD player, over USB MIDI. The
hk_cd plugin, which plays the CD through Volumio, tells its volume at /volume; POST /cd/volume/45 sets it.
"""
import json
import os
import re
import socket
import subprocess
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8097
IDLE_S = 1.0

# Where the Touch Display plugin keeps how long the screen stays on without a touch
TOUCH_DISPLAY = '/data/configuration/user_interface/touch_display/config.json'
X_ENV = dict(os.environ, DISPLAY=':0', XAUTHORITY='/home/volumio/.Xauthority')

# The CD player's sound card, a link to "card5", and the control numbers it takes on MIDI channel 1
CD_CARD = '/proc/asound/BC1'
CD_KEYS = {'play': 23, 'stop': 24, 'next': 25, 'previous': 26}
SKIPS = ('next', 'previous')

# Volumio's volume, told every 10 s by the hk_cd plugin: old means the plugin is gone, and the CD's sound with it
VOLUME_URL = 'http://127.0.0.1:3000/api/v1/commands/?cmd=volume&volume=%d'
VOLUME_KNOWN_S = 25

latest = {'text': 'idle', 'count': 0}
# what the page says (Spotify playing anywhere), what hear.py hears, and the screen's state from both
screen = {'page': False, 'heard': None, 'on': None}
# when tap.py last sent a level: the Pi itself plays
tapped = {'at': 0.0}
# how many of the CD player's keys were pressed from here, and the last one
pressed = {'count': 0, 'key': None}
volume = {'value': None, 'at': 0.0}
changed = threading.Condition()


def listen():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind(('127.0.0.1', PORT))
    sock.settimeout(IDLE_S)
    while True:
        try:
            text = sock.recv(64).decode(errors='replace').strip()
            if text.startswith('mic '):
                text = text[len('mic '):]
            else:
                tapped['at'] = time.time()
        except socket.timeout:
            text = 'idle'
            if 'idle' == latest['text']:
                continue
        with changed:
            latest['text'] = text
            latest['count'] += 1
            changed.notify_all()


def screen_timeout():
    try:
        with open(TOUCH_DISPLAY) as config:
            return int(json.load(config)['timeout']['value'])
    except (OSError, ValueError, KeyError, TypeError):
        return 120


def keep_screen_on(is_new_page=False):
    """
    A song playing or heard: the screen wakes up and stays on. Neither: it goes off after the plugin's timeout again.
    A page that has just loaded may be on a new X server, which knows nothing of it.
    """
    playing = screen['page'] or bool(screen['heard'] and screen['heard'].get('isPlaying'))
    if screen['on'] == playing and not is_new_page:
        return
    screen['on'] = playing
    command = ['xset', 's', 'reset', 'dpms', 'force', 'on', 'dpms', '0', '0', '0'] if playing else [
        'xset', 'dpms', '0', '0', str(screen_timeout())]
    subprocess.run(command, env=X_ENV, timeout=5, check=False)


def press(key):
    """Presses a key of the CD player. OSError when it is not plugged in."""
    port = os.open('/dev/snd/midiC%sD0' % os.readlink(CD_CARD)[len('card'):], os.O_WRONLY)
    try:
        os.write(port, bytes([0xB0, CD_KEYS[key], 127]))
        time.sleep(0.05)
        os.write(port, bytes([0xB0, CD_KEYS[key], 0]))
    finally:
        os.close(port)
    pressed['count'] += 1
    pressed['key'] = key
    heard = screen['heard']
    if not heard:
        return
    # shown at once: the disc takes a few seconds to start, and hear.py a moment to hear it stop
    if key in SKIPS:
        screen['heard'] = dict(heard, song=None, isUnknown=False)
    elif heard.get('isPlaying'):
        screen['heard'] = dict(heard, isPlaying=False, song=paused(heard.get('song')))
    elif 'play' == key:
        screen['heard'] = dict(heard, isStarting=True)


def known_volume():
    return volume['value'] if time.time() - volume['at'] < VOLUME_KNOWN_S else None


def set_volume(value):
    """OSError when Volumio does not answer, or does not play the CD."""
    if known_volume() is None:
        raise OSError('no volume')
    urllib.request.urlopen(VOLUME_URL % value, timeout=3).close()
    volume.update(value=value, at=time.time())


def paused(song):
    """The song, standing where it is now."""
    if not song:
        return None
    now_ms = int(time.time() * 1000)
    return dict(song, positionS=song['positionS'] + max(0, now_ms - song['heardAt']) / 1000.0, heardAt=now_ms)


class Levels(BaseHTTPRequestHandler):
    def send_json(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header('content-type', 'application/json')
        self.send_header('cache-control', 'no-store')
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()
        self.wfile.write(data)

    def send_nothing(self, code=204):
        self.send_response(code)
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()

    def read_json(self):
        return json.loads(self.rfile.read(int(self.headers.get('content-length') or 0)))

    def do_POST(self):
        asked = re.match(r'/cd/volume/(\d{1,3})$', self.path)
        if asked:
            try:
                set_volume(min(100, int(asked.group(1))))
            except OSError:
                self.send_nothing(503)
                return
            self.send_nothing()
            return
        if '/volume' == self.path:
            try:
                value = self.read_json()
            except ValueError:
                self.send_error(400)
                return
            volume.update(value=value if isinstance(value, int) else None, at=time.time())
            self.send_nothing()
            return
        if self.path.startswith('/cd/') and self.path[len('/cd/'):] in CD_KEYS:
            try:
                press(self.path[len('/cd/'):])
            except OSError:
                self.send_nothing(503)
                return
            self.send_nothing()
            return
        if '/heard' != self.path:
            self.send_error(404)
            return
        try:
            sent = self.read_json()
            heard, keys = sent['heard'], sent['keys']
        except (ValueError, KeyError, TypeError):
            self.send_error(400)
            return
        # sent before hear.py knew of the skip: that song is over
        if heard and keys != pressed['count'] and pressed['key'] in SKIPS:
            heard = dict(heard, song=None)
        screen['heard'] = heard
        keep_screen_on()
        self.send_nothing()

    def do_GET(self):
        if self.path.startswith('/screen?playing='):
            screen['page'] = self.path.endswith('=1')
            keep_screen_on(is_new_page=True)
            self.send_nothing()
            return
        if '/heard' == self.path:
            # the reader's clock may be off: it takes the times from this one
            heard = screen['heard']
            if heard and heard.get('isCd'):
                heard = dict(heard, volume=known_volume())
            self.send_json({'heard': heard, 'nowMs': int(time.time() * 1000)})
            return
        if '/state' == self.path:
            self.send_json({'playing': screen['page'], 'piPlays': time.time() - tapped['at'] < 2,
                            'keys': pressed['count'], 'key': pressed['key']})
            return
        if '/levels' != self.path:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('content-type', 'text/event-stream')
        self.send_header('cache-control', 'no-store')
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()
        seen = -1
        try:
            while True:
                with changed:
                    changed.wait_for(lambda: latest['count'] != seen, timeout=15)
                    text, seen = latest['text'], latest['count']
                self.wfile.write(('data: %s\n\n' % text).encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    threading.Thread(target=listen, daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1', PORT), Levels).serve_forever()
