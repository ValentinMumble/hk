#!/usr/bin/env python3
"""
The levels of the sound the Pi plays, for HK on its screen: takes them from tap.py over UDP and sends them on as server
sent events at http://127.0.0.1:8097/levels ("-12.3 -14.1": left and right in dB, "idle" once nothing plays).
Also keeps the screen on while a song plays anywhere: HK's page asks /screen?playing=1 or 0 as Spotify starts and stops.
"""
import json
import os
import socket
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8097
IDLE_S = 1.0

# Where the Touch Display plugin keeps how long the screen stays on without a touch
TOUCH_DISPLAY = '/data/configuration/user_interface/touch_display/config.json'
X_ENV = dict(os.environ, DISPLAY=':0', XAUTHORITY='/home/volumio/.Xauthority')

latest = {'text': 'idle', 'count': 0}
screen = {'playing': None}
changed = threading.Condition()


def listen():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind(('127.0.0.1', PORT))
    sock.settimeout(IDLE_S)
    while True:
        try:
            text = sock.recv(64).decode(errors='replace').strip()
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


def keep_screen_on(playing):
    """Playing: the screen wakes up and stays on. Stopped: it goes off after the plugin's timeout again."""
    if screen['playing'] == playing:
        return
    screen['playing'] = playing
    command = ['xset', 's', 'reset', 'dpms', 'force', 'on', 'dpms', '0', '0', '0'] if playing else [
        'xset', 'dpms', '0', '0', str(screen_timeout())]
    subprocess.run(command, env=X_ENV, timeout=5, check=False)


class Levels(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/screen?playing='):
            keep_screen_on(self.path.endswith('=1'))
            self.send_response(204)
            self.send_header('access-control-allow-origin', '*')
            self.end_headers()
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
