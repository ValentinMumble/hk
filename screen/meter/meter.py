#!/usr/bin/env python3
"""
The levels of the sound the Pi plays, for HK on its screen: takes them from tap.py over UDP and sends them on as server
sent events at http://127.0.0.1:8097/levels ("-12.3 -14.1": left and right in dB, "idle" once nothing plays).
Also keeps the screen on while a song plays anywhere: HK's page asks /screen?playing=1 or 0 as Spotify starts and stops.
hear.py sends the microphone's levels the same way, marked "mic", and POSTs the song it heard to /heard, which the page
reads; /state tells hear.py whether something plays already.
"""
import json
import os
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8097
IDLE_S = 1.0

# Where the Touch Display plugin keeps how long the screen stays on without a touch
TOUCH_DISPLAY = '/data/configuration/user_interface/touch_display/config.json'
X_ENV = dict(os.environ, DISPLAY=':0', XAUTHORITY='/home/volumio/.Xauthority')

latest = {'text': 'idle', 'count': 0}
# what the page says (Spotify playing anywhere), the song the microphone heard, and the screen's state from both
screen = {'page': False, 'heard': None, 'on': None}
# when tap.py last sent a level: the Pi itself plays
tapped = {'at': 0.0}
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


def keep_screen_on():
    """A song playing or heard: the screen wakes up and stays on. Neither: it goes off after the plugin's timeout again."""
    playing = screen['page'] or screen['heard'] is not None
    if screen['on'] == playing:
        return
    screen['on'] = playing
    command = ['xset', 's', 'reset', 'dpms', 'force', 'on', 'dpms', '0', '0', '0'] if playing else [
        'xset', 'dpms', '0', '0', str(screen_timeout())]
    subprocess.run(command, env=X_ENV, timeout=5, check=False)


class Levels(BaseHTTPRequestHandler):
    def send_json(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header('content-type', 'application/json')
        self.send_header('cache-control', 'no-store')
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if '/heard' != self.path:
            self.send_error(404)
            return
        length = int(self.headers.get('content-length') or 0)
        try:
            song = json.loads(self.rfile.read(length) or b'null')
        except ValueError:
            self.send_error(400)
            return
        screen['heard'] = song if isinstance(song, dict) else None
        keep_screen_on()
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.path.startswith('/screen?playing='):
            screen['page'] = self.path.endswith('=1')
            keep_screen_on()
            self.send_response(204)
            self.send_header('access-control-allow-origin', '*')
            self.end_headers()
            return
        if '/heard' == self.path:
            self.send_json(screen['heard'])
            return
        if '/state' == self.path:
            self.send_json({'playing': screen['page'], 'piPlays': time.time() - tapped['at'] < 2})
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
