#!/usr/bin/env python3
"""
The sound of an EP/BC-1 CD player on the Pi's USB, played on Volumio's output. Run by the hk_cd plugin, which decides who
plays: it says "sound" when the CD starts and waits for "go" (keeping what comes meanwhile, so no track loses its start),
then "quiet" once the CD has been stopped a few seconds and the output is free again. Told "stop", it leaves the output
at once, until the CD is started again. Python 3.7, nothing to install.
"""
import audioop
import collections
import fcntl
import os
import queue
import subprocess
import sys
import threading
import time

CARD = '/proc/asound/BC1'
SHARED = '/home/volumio/hk-screen/cd.conf'
FORMAT = ['-q', '-f', 'S16_LE', '-r', '44100', '-c', '2', '-t', 'raw']
RECORD = ['arecord', '-D', 'hkCd'] + FORMAT
# a third of a second ahead: enough for a busy Pi, short enough for the keys to feel direct
PLAY = ['aplay', '-D', 'volumio', '--buffer-time=300000', '--period-time=50000'] + FORMAT

STEP_S = 0.04
STEP_BYTES = int(44100 * STEP_S) * 4
# The player sends pure silence while it is paused, stopped or between two tracks, for up to 2.5 s there
SILENT_PEAK = 3
HOLD_S = 4
# Kept while waiting for the output
WAITING_S = 1
RETRY_S = 0.3
GIVE_UP_S = 10
PIPE_BYTES = 16384
F_SETPIPE_SZ = 1031

IDLE, ASKED, PLAYING, HELD = 'idle', 'asked', 'playing', 'held'


def say(word):
    print(word, flush=True)


class Output:
    """Volumio's output, opened with the first sound. Another player may take a moment to leave it: tried again."""

    def __init__(self):
        self.process = None
        self.waiting = collections.deque(maxlen=int(WAITING_S / STEP_S))
        self.retry_at = 0.0
        self.opened_at = 0.0
        self.failing_since = None

    def open(self, now):
        self.process = subprocess.Popen(PLAY, stdin=subprocess.PIPE, bufsize=0)
        self.opened_at = now
        fcntl.fcntl(self.process.stdin.fileno(), F_SETPIPE_SZ, PIPE_BYTES)

    def write(self, chunk):
        """False once it has refused the sound for too long."""
        now = time.time()
        self.waiting.append(chunk)
        if not self.process:
            if now < self.retry_at:
                return True
            self.open(now)
        try:
            while self.waiting:
                self.process.stdin.write(self.waiting[0])
                self.waiting.popleft()
        except BrokenPipeError:
            self.leave()
            self.failing_since = self.failing_since or now
            self.retry_at = now + RETRY_S
            return now - self.failing_since < GIVE_UP_S
        if now - self.opened_at > 2:
            self.failing_since = None
        return True

    def leave(self):
        """Free for others as this returns."""
        if self.process:
            self.process.kill()
            self.process.wait()
            self.process.stdin.close()
            self.process = None

    def close(self):
        self.leave()
        self.waiting.clear()
        self.retry_at = 0.0
        self.failing_since = None


class Cd:
    def __init__(self):
        self.output = Output()
        self.orders = queue.Queue()
        self.state = IDLE
        self.sound_at = 0.0

    def obey(self, order):
        if 'go' == order and ASKED == self.state:
            self.state = PLAYING
        elif 'stop' == order and self.state in (ASKED, PLAYING):
            self.output.close()
            self.state = HELD

    def rest(self):
        """The CD is stopped, or gone."""
        was_on = self.state in (ASKED, PLAYING)
        self.output.close()
        self.state = IDLE
        if was_on:
            say('quiet')

    def hear(self, chunk):
        while not self.orders.empty():
            self.obey(self.orders.get())
        now = time.time()
        is_sound = audioop.max(chunk, 2) > SILENT_PEAK
        if is_sound:
            self.sound_at = now
        if IDLE == self.state:
            if is_sound:
                self.state = ASKED
                self.output.waiting.append(chunk)
                say('sound')
        elif now - self.sound_at > HOLD_S:
            self.rest()
        elif ASKED == self.state:
            self.output.waiting.append(chunk)
        elif PLAYING == self.state and not self.output.write(chunk):
            print('The output stays busy', file=sys.stderr, flush=True)
            self.output.close()
            self.state = HELD
            say('quiet')

    def listen_to_orders(self):
        for line in sys.stdin:
            self.orders.put(line.strip())
        # Volumio is gone
        self.output.leave()
        os._exit(0)

    def run(self):
        threading.Thread(target=self.listen_to_orders, daemon=True).start()
        while True:
            if not os.path.exists(CARD):
                time.sleep(1)
                continue
            recorder = subprocess.Popen(RECORD, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=dict(
                os.environ, ALSA_CONFIG_PATH='/usr/share/alsa/alsa.conf:' + SHARED))
            chunk = recorder.stdout.read(STEP_BYTES)
            while len(chunk) == STEP_BYTES:
                self.hear(chunk)
                chunk = recorder.stdout.read(STEP_BYTES)
            # unplugged or switched off
            recorder.terminate()
            recorder.wait()
            self.rest()
            time.sleep(1)


if __name__ == '__main__':
    Cd().run()
