#!/usr/bin/env python3
"""
Started by ALSA for each song (the hk_meter plugin's stage in Volumio's sound chain): reads the sound it plays as WAV on
stdin and sends how loud left and right are, in dB, to the meter service 25 times a second. It must read everything until
the end, quickly: the sound waits on it.
"""
import audioop
import collections
import math
import socket
import struct
import sys
import time

ADDRESS = ('127.0.0.1', 8097)
STEP_S = 0.04
# The sound comes out of the DAC this long after it passes here: the sound card's buffer (22050 frames at 44.1 kHz)
DELAY_S = 0.5
FLOOR_DB = -60.0


def decibels(loudness, full):
    return max(FLOOR_DB, 20 * math.log10(loudness / full)) if loudness else FLOOR_DB


def main():
    source = sys.stdin.buffer
    header = source.read(44)
    if len(header) < 44:
        return
    channels, rate = struct.unpack('<HI', header[22:28])
    width = struct.unpack('<H', header[34:36])[0] // 8
    frame = channels * width
    chunk = max(frame, int(rate * STEP_S) * frame)
    full = float(2 ** (8 * width - 1))
    out = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    waiting = collections.deque()

    def send(text):
        try:
            out.sendto(text.encode(), ADDRESS)
        except OSError:
            pass

    while True:
        data = source.read(chunk)
        now = time.monotonic()
        if not data:
            break
        data = data[: len(data) - len(data) % frame]
        if 2 == channels:
            # the average of each slice, as on a VU meter: the loudest samples of most records are all near the top
            left = audioop.rms(audioop.tomono(data, width, 1, 0), width)
            right = audioop.rms(audioop.tomono(data, width, 0, 1), width)
        else:
            left = right = audioop.rms(data, width)
        waiting.append((now + DELAY_S, '%.1f %.1f' % (decibels(left, full), decibels(right, full))))
        while waiting and waiting[0][0] <= now:
            send(waiting.popleft()[1])
    send('%.1f %.1f' % (FLOOR_DB, FLOOR_DB))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Whatever happens, keep reading to the end, so the sound plays on
        while sys.stdin.buffer.read(65536):
            pass
