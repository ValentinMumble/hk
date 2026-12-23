"""
The disc that plays and where it is, from the track lists of the owner's CDs (cds.json, made by fetch_cds.py from their
Discogs collection). Shazam names a song, not a disc: the same song may be on several.
"""
import json
import re
import unicodedata

# Sung or cut another way: its times are not the disc's
OTHER_TAKE = r'[(\[-].*\b(re)?(mix|live|edit|demo|acoustic|session)'
NOTES = r'master|version|edit|mix|live|mono|stereo|deluxe|feat|\bft\b|\bwith\b|bonus|explicit'


def plain(name):
    """Lowercase, no accents, no punctuation, no "(2011 Remaster)", no leading "the": enough to compare names loosely."""
    name = re.sub(r'\s*[(\[][^)\]]*(%s)[^)\]]*[)\]]' % NOTES, '', name, flags=re.IGNORECASE)
    name = re.sub(r'\s+-\s+.*(%s).*$' % NOTES, '', name, flags=re.IGNORECASE)
    name = unicodedata.normalize('NFD', name.replace('&', ' and '))
    name = ''.join(letter for letter in name if not unicodedata.combining(letter)).lower()
    return re.sub(r'^the ', '', re.sub(r'[\W_]+', ' ', name).strip())


def is_by(heard, artist):
    """Shazam's artist may name guests, Discogs' several at once."""
    one, other = ' %s ' % plain(heard), ' %s ' % plain(artist)
    return bool(one.strip() and other.strip()) and (one in other or other in one)


def is_same(found, disc, song):
    """
    Whether Shazam's song, on this disc of the owner's or on none, is the one shown. It may name it after another edition;
    and a guess stands against a title spelled another way ("Pts. 1-5"), but not against a song of a disc they own.
    """
    if disc and not song.get('disc'):
        return False
    is_titled = plain(found['title']) == plain(song['title'])
    if song.get('isGuess'):
        return is_titled or not disc and is_by(found['artist'], song['artist'])
    return is_titled and is_by(found['artist'], song['artist'])


def has_same_times(found, song):
    """Whether the place Shazam gives is one in this song: a remix has other times."""
    takes = [bool(re.search(OTHER_TAKE, one['title'], flags=re.IGNORECASE)) for one in (found, song)]
    return plain(found['title']) == plain(song['title']) and takes[0] == takes[1]


def guess(disc, at, now):
    """The disc's song at this place, which starts now, before Shazam has heard it; None when there is none."""
    if not 0 <= at < len(disc['tracks']):
        return None
    track = disc['tracks'][at]
    return {'title': track['title'], 'artist': track['artist'], 'album': disc['title'], 'artwork': disc.get('cover'),
            'key': 'cd-%d-%s' % (at, plain(track['title'])), 'positionS': 0.0, 'heardAt': int(now * 1000),
            'since': int(now * 1000), 'correctedS': 0.0, 'disc': dict(disc, at=at), 'isGuess': True}


def length_of(song):
    """In seconds, as printed on the disc's sleeve, so a few seconds off at times; None when it is not known."""
    disc = (song or {}).get('disc')
    return disc['tracks'][disc['at']].get('lengthS') if disc else None


def load(path):
    try:
        with open(path) as cds:
            return json.load(cds)
    except (OSError, ValueError):
        return []


class Collection:
    def __init__(self, cds):
        # one entry per disc: a player only goes on to the next track of the one it holds
        self.discs = [(cd, disc) for cd in cds for disc in cd['discs']]
        self.current = None
        self.previous = None

    def disc_of(self, song):
        """
        The owner's disc that has this song: {title, artist, released, cover, tracks, at (the song's place)}, or None.
        """
        key = plain(song['title'])
        if key != self.current:
            self.previous, self.current = self.current, key
        found = []
        for cd, disc in self.discs:
            for at, track in enumerate(disc):
                if plain(track['title']) == key and is_by(song['artist'], track['artist']):
                    found.append((self.likeness(cd, disc, at, song), cd, disc, at))
                    break
        if not found:
            return None
        _, cd, disc, at = max(found, key=lambda one: one[0])
        return {'title': cd['title'], 'artist': cd['artist'], 'released': cd.get('released'), 'cover': cd.get('cover'),
                'tracks': disc, 'at': at}

    def likeness(self, cd, disc, at, song):
        """The disc where the song heard before this one comes before it; then Shazam's album; then an album over a box."""
        follows = at > 0 and plain(disc[at - 1]['title']) == self.previous
        return follows, plain(cd['title']) == plain(song.get('album') or ''), -len(cd['discs'])
