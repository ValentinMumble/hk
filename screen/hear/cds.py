"""
The next song of the CD that plays, from the track lists of the owner's CDs (cds.json, made by scripts/cds.mjs from their
Discogs collection). Shazam names a song, not a disc: the same song may be on several.
"""
import json
import re
import unicodedata

NOTES = r'remaster|version|edit|mix|live|mono|stereo|deluxe|feat|\bft\b|\bwith\b|bonus|explicit'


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

    def next_song(self, song):
        """The track after this song on the owner's disc that has it: {title, artist}, or None."""
        key = plain(song['title'])
        if key != self.current:
            self.previous, self.current = self.current, key
        found = []
        for cd, disc in self.discs:
            for at, track in enumerate(disc):
                if plain(track['title']) == key and is_by(song['artist'], track['artist']):
                    found.append((self.likeness(cd, disc, at, song), disc, at))
                    break
        if not found:
            return None
        _, disc, at = max(found, key=lambda one: one[0])
        return disc[at + 1] if at + 1 < len(disc) else None

    def likeness(self, cd, disc, at, song):
        """The disc where the song heard before this one comes before it; then Shazam's album; then an album over a box."""
        follows = at > 0 and plain(disc[at - 1]['title']) == self.previous
        return follows, plain(cd['title']) == plain(song.get('album') or ''), -len(cd['discs'])
