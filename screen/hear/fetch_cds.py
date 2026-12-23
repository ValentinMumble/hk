#!/usr/bin/env python3
"""
The track lists of the owner's CDs, from their Discogs collection, for cds.py: written to cds.json beside this file. Run
once a day by hk-cds.timer. A CD already in the file is not asked again. Needs DISCOGS_TOKEN in the agent's .env, a
personal token from Discogs' developer settings. The file stays as it is when anything fails.
"""
import json
import os
import re
import time
import urllib.parse
import urllib.request

AGENT_ENV = '/home/volumio/hk-agent/.env'
CDS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cds.json')
API = 'https://api.discogs.com/'
# Discogs takes 60 requests a minute
PAUSE_S = 1.1
# What is kept of a CD: one kept with less is asked again
KEPT = 2


def read_token():
    try:
        with open(AGENT_ENV) as env:
            for line in env:
                if line.startswith('DISCOGS_TOKEN='):
                    return line.split('=', 1)[1].strip()
    except OSError:
        pass
    return ''


def ask(token, path):
    time.sleep(PAUSE_S)
    request = urllib.request.Request(API + path, headers={
        'authorization': 'Discogs token=' + token, 'user-agent': 'hk/1.0 +https://hk.vumble.dev'})
    with urllib.request.urlopen(request, timeout=20) as answer:
        return json.loads(answer.read().decode())


def name_of(artists):
    """"Cluster (4)": Discogs numbers the artists that share a name, and stars the ones written another way."""
    return ' & '.join(re.sub(r'\*$', '', re.sub(r' \(\d+\)$', '', artist['name'])) for artist in artists)


def discs_of(tracklist):
    """
    The CDs in a Discogs track list, each with its tracks in order. Positions are written "3", "1-3", "1.03", "CD-3" or
    "CD1-3"; the sides of a record ("A1") and a DVD in the same box are left out. The parts of a track ("4a", "4b")
    follow each other.
    """
    discs = {}

    def add(track, position):
        found = re.match(r'(?:cd[\s-]*)?(?:(\d+)[-.])?(\d+)$', position.strip(), re.IGNORECASE)
        if found:
            discs.setdefault(int(found.group(1) or 1), []).append((int(found.group(2)), track))
        return bool(found)

    for track in tracklist:
        parts = track.get('sub_tracks') or []
        if 'heading' == track.get('type_'):
            continue
        if track.get('position'):
            add(track, re.sub(r'(\d)[a-z]$', r'\1', track['position'], flags=re.IGNORECASE))
        # a suite: its parts are tracks of their own, or parts of one
        elif parts and not any([add(part, part.get('position') or '') for part in parts]):
            add(track, re.sub(r'\D+$', '', parts[0].get('position') or ''))
    return [[track for _, track in sorted(discs[number], key=lambda one: one[0])] for number in sorted(discs)]


def seconds_of(length):
    """"3:22" or "1:02:03" on the sleeve, None when it is not told."""
    if not re.match(r'\d+(:\d\d)+$', length or ''):
        return None
    seconds = 0
    for part in length.split(':'):
        seconds = seconds * 60 + int(part)
    return seconds


def owned_cds(token):
    """The Discogs ids of the collection's CDs, and the cover of each."""
    user = urllib.parse.quote(ask(token, 'oauth/identity')['username'])
    covers, page, pages = {}, 1, 1
    while page <= pages:
        listed = ask(token, 'users/%s/collection/folders/0/releases?per_page=100&page=%d' % (user, page))
        pages = listed['pagination']['pages']
        for release in listed['releases']:
            about = release['basic_information']
            if any('cd' in one['name'].lower() for one in about.get('formats') or []):
                covers[release['id']] = about.get('cover_image') or None
        page += 1
    return covers


def first_released(token, release):
    """When the album came out, not this pressing of it: "1979-06-00" for June 1979, or a year."""
    if not release.get('master_id'):
        return release.get('released') or None
    master = ask(token, 'masters/%d' % release['master_id'])
    year = str(master.get('year') or '')
    day = ask(token, 'releases/%d' % master['main_release']).get('released') or ''
    return day if day.startswith(year) and day else year or None


def track_lists(token, cd_id):
    release = ask(token, 'releases/%d' % cd_id)
    artist = name_of(release['artists'])
    return {
        'id': cd_id,
        'kept': KEPT,
        'artist': artist,
        'title': release['title'],
        'released': first_released(token, release),
        'discs': [[{'title': track['title'], 'artist': name_of(track['artists']) if track.get('artists') else artist,
                    'lengthS': seconds_of(track.get('duration'))} for track in disc]
                  for disc in discs_of(release['tracklist'])],
    }


def main():
    token = read_token()
    if not token:
        print('No DISCOGS_TOKEN in %s: no next song for the CDs' % AGENT_ENV)
        return
    try:
        with open(CDS) as before:
            known = {cd['id']: cd for cd in json.load(before)}
    except (OSError, ValueError):
        known = {}
    cds = []
    for cd_id, cover in owned_cds(token).items():
        if known.get(cd_id, {}).get('kept') != KEPT:
            known[cd_id] = track_lists(token, cd_id)
            print('New: %s, %s' % (known[cd_id]['artist'], known[cd_id]['title']), flush=True)
        cds.append(dict(known[cd_id], cover=cover))
    with open(CDS + '.new', 'w') as target:
        json.dump(cds, target, indent=1)
    os.replace(CDS + '.new', CDS)
    print('%d CDs' % len(cds))


if __name__ == '__main__':
    main()
