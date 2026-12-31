#!/usr/bin/env python3
"""
The levels of the sound the Pi plays, for HK on its screen: takes them from tap.py over UDP and sends them on as server
sent events at http://127.0.0.1:8097/levels ("-12.3 -14.1": left and right in dB, "idle" once nothing plays).
Also keeps the screen on while a song plays anywhere: HK's page asks /screen?playing=1 or 0 as Spotify starts and stops.
Spotify starting stops the CD (on the Pi itself, the hk_cd plugin has done it already).
hear.py sends the levels it hears the same way, marked "mic", and POSTs what it hears (a CD player's song, or the one a
microphone hears) to /heard, which the page and the agent read; /changes tells the agent when that answer changes, so
that nothing has to ask every few seconds. /state tells hear.py whether something plays already.
POST /cd/play (which also pauses), stop, next or previous presses that key of the EP/BC-1 CD player, over USB MIDI. The
hk_cd plugin, which plays the CD through Volumio, tells its volume at /volume; POST /cd/volume/45 sets it. POST
/cd/recheck has hear.py name the song again. POST /cd/track/4 goes to the fifth track, when the disc is known. /cds
lists the owner's CDs, to tell which one plays when Shazam does not know its songs: POST /cd/disc/<its id>.
The player's battery would be kept full all day by the Pi's USB, which wears it. It needs no USB power to send its
sound, so the ports have none while it is alone on them: POST /cd/charge charges it, or stops.
"""
import ctypes
import fcntl
import glob
import json
import os
import re
import socket
import subprocess
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cds

PORT = 8097
IDLE_S = 1.0
# How soon /changes sees a change, and how often it writes without one, to notice a reader that left
LOOK_EVERY_S = 0.2
BEAT_S = 15

# Where the Touch Display plugin keeps how long the screen stays on without a touch
TOUCH_DISPLAY = '/data/configuration/user_interface/touch_display/config.json'
X_ENV = dict(os.environ, DISPLAY=':0', XAUTHORITY='/home/volumio/.Xauthority')

# The CD player's sound card, a link to "card5", and the control numbers it takes on MIDI channel 1
CD_CARD = '/proc/asound/BC1'
CD_KEYS = {'play': 23, 'stop': 24, 'next': 25, 'previous': 26}
# Not keys of the player: hear.py listens again, or takes the disc picked
RECHECK = 'recheck'
DISC = 'disc'
# After these, the song shown is not the one known so far
NEW_SONG = ('next', 'previous', RECHECK, DISC)
# the track lists of the owner's CDs, if any (fetch_cds.py)
CDS = '/home/volumio/hk-screen/cds.json'

# The player only knows next and previous: a track further away takes several presses, this far apart
PRESS_EVERY_S = 0.3
# hear.py names the song within this: later, the disc may have gone on to the next one
NAMED_WITHIN_S = 40

# The USB hub of a Pi 3, whose four ports share one switch (the first one is the Pi's own network chip)
HUB = '/sys/bus/usb/devices/1-1'
HUB_IDS = ('0424', '9514')
CD_IDS = ('2367', '9d24')
SWITCH_PORT = 2
CHECK_EVERY_S = 10
# A page that reloads says 0, then 1 again: Spotify starts only after it was stopped this long
STOPPED_S = 5
# hear.py knows of a stop once it is silent: until then it may still tell of a CD that plays
STOPS_WITHIN_S = 2
# About three quarters of the battery (2000 mAh) on the 500 mA of a Pi's port: never full, which it likes better
CHARGE_S = 3 * 3600

# Volumio's volume, told every 10 s by the hk_cd plugin: old means the plugin is gone, and the CD's sound with it
VOLUME_URL = 'http://127.0.0.1:3000/api/v1/commands/?cmd=volume&volume=%d'
VOLUME_KNOWN_S = 25

latest = {'text': 'idle', 'count': 0}
# what the page says (Spotify playing anywhere), what hear.py hears, and the screen's state from both
screen = {'page': False, 'stoppedAt': 0.0, 'heard': None, 'on': None}
# which song of its disc plays, as hear.py counts them while it does not know the disc, and how long the ones before were
counted = {'spot': None}
# when tap.py last sent a level: the Pi itself plays
tapped = {'at': 0.0}
# how many of the CD player's keys were pressed from here (Recheck too), the last one, and the song it should lead to
pressed = {'count': 0, 'key': None, 'at': float('-inf'), 'guess': None}
volume = {'value': None, 'at': 0.0}
# the track asked for, until the song named says whether the presses led there; and whether previous goes back to the
# start of the song first, as on many players, seen from where the first jump back lands
jump = {'to': None, 'disc': None, 'isBack': False, 'tries': 0, 'until': 0.0}
previous = {'restarts': False}
# whether the ports have power, whether the CD player charges (since when, on a clock that never jumps), and whether it
# is the one thing on them, None on another Pi
usb = {'isOn': True, 'isCharging': False, 'since': 0.0, 'isCdAlone': None}
usb_lock = threading.Lock()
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
    A page that has just loaded may be on a new X server, which knows nothing of it, and goes black by itself after ten
    minutes without a touch, whatever plays: "s off" ends that.
    """
    playing = screen['page'] or bool(screen['heard'] and screen['heard'].get('isPlaying'))
    if screen['on'] == playing and not is_new_page:
        return
    screen['on'] = playing
    command = ['xset', 's', 'off', 's', 'reset', 'dpms', 'force', 'on', 'dpms', '0', '0', '0'] if playing else [
        'xset', 's', 'off', 'dpms', '0', '0', str(screen_timeout())]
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
    show_pressed(key)


def leads_to(key):
    """The song this key starts, by the disc's order; None when the disc is not known, or has none there."""
    disc = known_disc(screen['heard'])
    if not disc or key not in ('next', 'previous'):
        return None
    to = jump['to']
    if to is None:
        to = disc['at'] + 1 if 'next' == key else max(0, disc['at'] - (0 if previous['restarts'] else 1))
    return cds.guess(disc, to, time.time())


def pick_disc(disc_id):
    """The owner says which disc plays. OSError when there is no such disc, or no CD."""
    heard, spot = screen['heard'], counted['spot'] or {}
    if not heard or not heard.get('isCd'):
        raise OSError('no CD')
    started = spot.get('heardAt', int(time.time() * 1000))
    disc = cds.Collection(cds.load(CDS)).picked(disc_id, spot.get('at', 0))
    if not disc:
        raise OSError('no such disc')
    # the one that was there before a long pause: its song goes on
    last = counted.get('last')
    if last and last['disc']['tracks'] == disc['tracks'] and last['heardAt'] >= started:
        song = dict(last, isGuess=True)
    else:
        song = dict(cds.guess(disc, disc['at'], started / 1000.0), positionS=spot.get('positionS', 0.0))
    jump['to'] = None
    show_pressed(DISC, song)


def show_pressed(key, guess=None):
    pressed.update(guess=guess or leads_to(key), count=pressed['count'] + 1, key=key, at=time.monotonic())
    heard = screen['heard']
    if not heard:
        return
    # shown at once: the disc takes a few seconds to start, and hear.py a moment to hear it stop
    if key in NEW_SONG:
        screen['heard'] = dict(heard, song=pressed['guess'], isUnknown=False)
    elif heard.get('isPlaying'):
        screen['heard'] = dict(heard, isPlaying=False, song=paused(heard.get('song')))
    elif 'play' == key:
        screen['heard'] = dict(heard, isStarting=True)


def known_disc(heard):
    return ((heard or {}).get('song') or {}).get('disc')


def skip(steps):
    """OSError when the player is off. Only the first press is waited for: the agent gives up after 4 seconds."""
    if not steps:
        return
    key = 'next' if steps > 0 else 'previous'
    others = abs(steps) - 1 + (1 if steps < 0 and previous['restarts'] else 0)
    press(key)
    threading.Thread(target=press_again, args=(key, others), daemon=True).start()


def press_again(key, times):
    try:
        for _ in range(times):
            time.sleep(PRESS_EVERY_S)
            press(key)
    except OSError:
        # just switched off
        pass


def play_track(to):
    """OSError when the disc is not known, has no such track, or the player is off."""
    disc = known_disc(screen['heard'])
    if not disc or to >= len(disc['tracks']):
        raise OSError('no such track')
    jump.update(to=to, disc=disc['tracks'], isBack=to < disc['at'], tries=2, until=time.monotonic() + NAMED_WITHIN_S)
    skip(to - disc['at'])


def check_jump(heard):
    """The song is named: from another track than the one asked for, it goes on, twice at most."""
    disc, to, song = known_disc(heard), jump['to'], (heard or {}).get('song')
    if to is None or not song or song.get('isGuess'):
        return
    is_wrong = disc and disc['tracks'] == jump['disc'] and disc['at'] != to and time.monotonic() <= jump['until']
    if is_wrong and jump['isBack'] and abs(disc['at'] - to) == 1:
        previous['restarts'] = disc['at'] > to
    if not is_wrong or not jump['tries']:
        jump['to'] = None
        return
    print('Track %d instead of %d: pressing again' % (disc['at'] + 1, to + 1), flush=True)
    jump.update(tries=jump['tries'] - 1, until=time.monotonic() + NAMED_WITHIN_S)
    try:
        skip(to - disc['at'])
    except OSError:
        # just switched off
        jump['to'] = None


def spotify_plays(is_playing):
    """What the page says of Spotify, on any device. It starts: the CD stops, as whoever starts last is the one heard."""
    now = time.monotonic()
    starts = is_playing and not screen['page'] and now - screen['stoppedAt'] > STOPPED_S
    if screen['page'] and not is_playing:
        screen['stoppedAt'] = now
    screen['page'] = is_playing
    heard = screen['heard']
    if starts and heard and heard.get('isCd') and heard.get('isPlaying'):
        try:
            press('stop')
        except OSError:
            # just switched off
            pass


class Transfer(ctypes.Structure):
    """usbdevfs_ctrltransfer, from linux/usbdevice_fs.h."""
    _fields_ = [('type', ctypes.c_uint8), ('request', ctypes.c_uint8), ('value', ctypes.c_uint16),
                ('index', ctypes.c_uint16), ('length', ctypes.c_uint16), ('timeout', ctypes.c_uint32),
                ('data', ctypes.c_void_p)]


def usb_file(device, name):
    with open('%s/%s' % (device, name)) as content:
        return content.read().strip()


def usb_ids(device):
    return usb_file(device, 'idVendor'), usb_file(device, 'idProduct')


def plugged():
    """What is on the four ports."""
    found = []
    for device in glob.glob(HUB + '.[2-5]'):
        try:
            found.append(usb_ids(device))
        except OSError:
            # just unplugged
            pass
    return found


def switch_usb(is_on):
    """The power of the four ports. OSError on another Pi, or without the udev rule."""
    if usb_ids(HUB) != HUB_IDS:
        raise OSError('not the hub of a Pi 3')
    port_power, set_feature, clear_feature, to_port = 8, 3, 1, 0x23
    control = 3 << 30 | ctypes.sizeof(Transfer) << 16 | ord('U') << 8
    hub = os.open('/dev/bus/usb/%03d/%03d' % (int(usb_file(HUB, 'busnum')), int(usb_file(HUB, 'devnum'))), os.O_RDWR)
    try:
        fcntl.ioctl(hub, control, Transfer(to_port, set_feature if is_on else clear_feature, port_power, SWITCH_PORT, 0,
                                           2000, None))
    finally:
        os.close(hub)
    usb['isOn'] = is_on


def settle_usb(is_charge_over=False):
    """
    Power for what needs it: the CD player when it charges, anything else on the ports, and whatever comes next while
    they are empty. A player switched off without power leaves them too, so off stays off. A charge that ends cuts the
    power even when the Pi does not see the player: it may still be drawing it.
    """
    with usb_lock:
        devices = plugged()
        has_others = any(ids != CD_IDS for ids in devices)
        is_needed = usb['isCharging'] or has_others or (usb['isOn'] and not devices and not is_charge_over)
        if is_needed != usb['isOn']:
            switch_usb(is_needed)
        usb['isCdAlone'] = not has_others and (usb['isCharging'] or not usb['isOn'])


def charge(is_charging):
    usb.update(isCharging=is_charging, since=time.monotonic())
    settle_usb(is_charge_over=not is_charging)


def watch_usb():
    try:
        # it may have been off when this service stopped
        switch_usb(True)
        while True:
            time.sleep(CHECK_EVERY_S)
            if usb['isCharging'] and time.monotonic() - usb['since'] > CHARGE_S:
                charge(False)
            else:
                settle_usb()
    except OSError as error:
        print('No switch for the USB power: %s' % error, flush=True)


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


def what_is_heard():
    heard = screen['heard']
    if heard and heard.get('isCd'):
        heard = dict(heard, volume=known_volume())
    return {'heard': heard, 'isCharging': usb['isCharging'] if usb['isCdAlone'] else None}


class Levels(BaseHTTPRequestHandler):
    def send_json(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header('content-type', 'application/json')
        self.send_header('cache-control', 'no-store')
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()
        self.wfile.write(data)

    def send_stream(self):
        self.send_response(200)
        self.send_header('content-type', 'text/event-stream')
        self.send_header('cache-control', 'no-store')
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()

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
        asked = re.match(r'/cd/track/(\d{1,2})$', self.path)
        if asked:
            try:
                play_track(int(asked.group(1)))
            except OSError:
                self.send_nothing(503)
                return
            self.send_nothing()
            return
        asked = re.match(r'/cd/disc/(\d+-\d+)$', self.path)
        if asked:
            try:
                pick_disc(asked.group(1))
            except OSError:
                self.send_nothing(503)
                return
            self.send_nothing()
            return
        if '/cd/' + RECHECK == self.path:
            show_pressed(RECHECK)
            self.send_nothing()
            return
        if '/cd/charge' == self.path:
            try:
                if not usb['isCdAlone']:
                    raise OSError('no CD player to charge')
                charge(not usb['isCharging'])
            except OSError:
                self.send_nothing(503)
                return
            self.send_nothing()
            return
        if self.path.startswith('/cd/') and self.path[len('/cd/'):] in CD_KEYS:
            # a key pressed since says something else
            jump['to'] = None
            key = self.path[len('/cd/'):]
            try:
                press(key)
            except OSError:
                self.send_nothing(503)
                return
            disc = known_disc({'song': pressed['guess']})
            if disc and 'previous' == key:
                # not pressed again, only seen where it lands
                jump.update(to=disc['at'], disc=disc['tracks'], isBack=True, tries=0,
                            until=time.monotonic() + NAMED_WITHIN_S)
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
        # sent before hear.py knew of the key: that song is over, or in doubt
        if heard and keys != pressed['count'] and pressed['key'] in NEW_SONG:
            heard = dict(heard, song=pressed['guess'])
        if heard and 'stop' == pressed['key'] and time.monotonic() - pressed['at'] < STOPS_WITHIN_S:
            heard = dict(heard, isPlaying=False)
        screen['heard'] = heard
        counted['spot'] = sent.get('spot')
        if known_disc(heard):
            counted['last'] = heard['song']
        check_jump(heard)
        keep_screen_on()
        self.send_nothing()

    def do_GET(self):
        if self.path.startswith('/screen?playing='):
            spotify_plays(self.path.endswith('=1'))
            keep_screen_on(is_new_page=True)
            self.send_nothing()
            return
        if '/heard' == self.path:
            # the reader's clock may be off: it takes the times from this one
            self.send_json(dict(what_is_heard(), nowMs=int(time.time() * 1000)))
            return
        if '/changes' == self.path:
            self.tell_changes()
            return
        if '/cds' == self.path:
            lengths = [] if known_disc(screen['heard']) else (counted['spot'] or {}).get('lengths', [])
            self.send_json({'discs': cds.Collection(cds.load(CDS)).listed(lengths)})
            return
        if '/state' == self.path:
            self.send_json({'playing': screen['page'], 'piPlays': time.time() - tapped['at'] < 2,
                            'keys': pressed['count'], 'key': pressed['key'], 'guess': pressed['guess']})
            return
        if '/levels' != self.path:
            self.send_error(404)
            return
        self.send_stream()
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

    def tell_changes(self):
        self.send_stream()
        told, told_at = None, 0.0
        try:
            while True:
                now = what_is_heard()
                is_new = now != told
                if is_new or time.monotonic() - told_at > BEAT_S:
                    self.wfile.write(b'data: changed\n\n' if is_new else b': still here\n\n')
                    self.wfile.flush()
                    told, told_at = now, time.monotonic()
                time.sleep(LOOK_EVERY_S)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    threading.Thread(target=listen, daemon=True).start()
    threading.Thread(target=watch_usb, daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1', PORT), Levels).serve_forever()
