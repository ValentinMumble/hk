"""
The song a microphone hears, for HK on the Pi's screen: POST a few seconds of sound (a WAV file) with the owner's key,
get back the song Shazam knows it as. ShazamIO computes the sound's signature and asks Shazam's own API, the one its apps
use: it needs Python 3.10, which the Pi does not have, so it runs here. Anyone else gets 401.
"""
import asyncio
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler

from shazamio import Shazam

# 8 seconds of 16-bit sound at 48 kHz in stereo, with room to spare
MOST_BYTES = 3_000_000
# Shazam answers in about a second: later, the sound is better sent again
TIMEOUT_S = 8


def is_owner(header):
    owner_key = os.environ.get('OWNER_KEY', '')
    given = header[len('Bearer '):] if header.startswith('Bearer ') else ''
    return bool(owner_key) and hmac.compare_digest(given.encode(), owner_key.encode())


def album_of(track):
    for section in track.get('sections', []):
        for item in section.get('metadata', []):
            if 'Album' == item.get('title'):
                return item.get('text')
    return None


def song_of(answer):
    """The song in Shazam's answer, or None. `offset` is where the song stands about 3.9 seconds into the sound sent."""
    track = answer.get('track')
    matches = answer.get('matches') or []
    if not track or not matches:
        return None
    images = track.get('images') or {}
    return {
        'title': track.get('title'),
        'artist': track.get('subtitle'),
        'album': album_of(track),
        'artwork': images.get('coverarthq') or images.get('coverart'),
        'offsetS': matches[0].get('offset'),
        'key': track.get('key'),
        'isrc': track.get('isrc'),
        'url': track.get('url'),
    }


async def recognize(sound):
    return song_of(await asyncio.wait_for(Shazam().recognize(sound), TIMEOUT_S))


class handler(BaseHTTPRequestHandler):
    def answer(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header('content-type', 'application/json')
        self.send_header('cache-control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        length = int(self.headers.get('content-length') or 0)
        if not 0 < length <= MOST_BYTES:
            return self.answer(400, {'error': 'Send a WAV file of a few seconds'})
        # read before any answer, or the sender is cut off mid-send
        sound = self.rfile.read(length)
        if not is_owner(self.headers.get('authorization', '')):
            return self.answer(401, {'error': 'This is private'})
        try:
            song = asyncio.run(recognize(sound))
        except Exception as error:  # Shazam unreachable, or a sound it could not read
            return self.answer(502, {'error': 'Shazam: %s' % (error or type(error).__name__)})
        return self.answer(200, {'song': song})
