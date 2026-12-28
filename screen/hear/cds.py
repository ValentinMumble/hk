"""
The disc that plays and where it is, from the track lists of the owner's CDs (cds.json, made by fetch_cds.py from their
Discogs collection). Shazam names a song, not a disc: the same song may be on several.
"""
import difflib
import json
import re
import unicodedata

# A song's length on the player, from its first sound to the next song's, may be this far from the one on the sleeve
LENGTH_OFF_S = 3
# Sung or cut another way: its times are not the disc's
OTHER_TAKE = r'[(\[-].*\b(re)?(mix|live|edit|demo|acoustic|session)'
NOTES = r'master|version|edit|mix|live|mono|stereo|deluxe|feat|\bft\b|\bwith\b|bonus|explicit|soundtrack'
# Two titles this alike (1: the same) are one, spelled two ways
ALIKE = 0.8


def plain(name):
    """
    Lowercase, no accents, no punctuation, no "(2011 Remaster)", no "(From a film)", no leading "the": enough to compare
    names loosely.
    """
    name = re.sub(r'\s*[(\[](from\b|[^)\]]*(%s))[^)\]]*[)\]]' % NOTES, '', name, flags=re.IGNORECASE)
    name = re.sub(r'\s+-\s+(from\b|.*(%s)).*$' % NOTES, '', name, flags=re.IGNORECASE)
    name = unicodedata.normalize('NFD', name.replace('&', ' and '))
    name = ''.join(letter for letter in name if not unicodedata.combining(letter)).lower()
    return re.sub(r'^the ', '', re.sub(r'[\W_]+', ' ', name).strip())


def title_key(song):
    """The same for "Hide Away" and "Hideaway"."""
    return plain(song['title']).replace(' ', '')


def is_titled(one, other):
    return title_key(one) == title_key(other)


def is_spelled_alike(one, other):
    """ "Pts. 1-5" and "Parts 1-5"."""
    return difflib.SequenceMatcher(None, title_key(one), title_key(other)).ratio() >= ALIKE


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
    if song.get('isGuess'):
        return is_titled(found, song) or not disc and is_by(found['artist'], song['artist'])
    is_named = is_titled(found, song) or not disc and is_spelled_alike(found, song)
    return is_named and is_by(found['artist'], song['artist'])


def has_same_times(found, song):
    """Whether the place Shazam gives is one in this song: a remix has other times."""
    takes = [bool(re.search(OTHER_TAKE, one['title'], flags=re.IGNORECASE)) for one in (found, song)]
    return is_titled(found, song) and takes[0] == takes[1]


def guess(disc, at, now):
    """The disc's song at this place, which starts now, before Shazam has heard it; None when there is none."""
    if not 0 <= at < len(disc['tracks']):
        return None
    track = disc['tracks'][at]
    return {'title': track['title'], 'artist': track['artist'], 'album': disc['title'], 'artwork': disc.get('cover'),
            'key': 'cd-%d-%s' % (at, plain(track['title'])), 'positionS': 0.0, 'heardAt': int(now * 1000),
            'since': int(now * 1000), 'correctedS': 0.0, 'disc': dict(disc, at=at), 'isGuess': True}


def disc_in(song):
    """The owner's disc the song is on, None when it is not known, or for no song."""
    return (song or {}).get('disc')


def length_of(song):
    """In seconds, as printed on the disc's sleeve, so a few seconds off at times; None when it is not known."""
    disc = disc_in(song)
    return disc['tracks'][disc['at']].get('lengthS') if disc else None


def load(path):
    try:
        with open(path) as cds:
            return json.load(cds)
    except (OSError, ValueError):
        return []


def id_of(cd, disc):
    return '%d-%d' % (cd['id'], cd['discs'].index(disc))


def disc_at(cd, disc, at):
    """What HK shows of a disc: {title, artist, released, cover, tracks, at (the song's place)}."""
    return {'title': cd['title'], 'artist': cd['artist'], 'released': cd.get('released'), 'cover': cd.get('cover'),
            'tracks': disc, 'at': at}


class Collection:
    def __init__(self, cds):
        # one entry per disc: a player only goes on to the next track of the one it holds
        self.discs = [(cd, disc) for cd in cds for disc in cd['discs']]
        self.current = None
        self.previous = None

    def listed(self, lengths):
        """Every disc, to pick the one that plays: those whose songs are as long as the ones just heard come first."""
        likely = [disc for _, disc in self.fitting(lengths)]
        found = [{'id': id_of(cd, disc), 'title': cd['title'], 'artist': cd['artist'], 'released': cd.get('released'),
                  'cover': cd.get('cover'), 'number': cd['discs'].index(disc) + 1 if len(cd['discs']) > 1 else None,
                  'isLikely': disc in likely} for cd, disc in self.discs]
        return sorted(found, key=lambda one: (not one['isLikely'], plain(one['artist']), one['released'] or '', one['id']))

    def picked(self, disc_id, at):
        """The disc of this id, at this place or its last one; None when there is none."""
        for cd, disc in self.discs:
            if disc and id_of(cd, disc) == disc_id:
                return disc_at(cd, disc, min(at, len(disc) - 1))
        return None

    def fitting(self, lengths):
        """The discs whose first songs are this long (None: not known, it was skipped); none before a song has ended."""
        if not any(lengths):
            return []
        return [(cd, disc) for cd, disc in self.discs if len(disc) > len(lengths) and all(
            length is None or track.get('lengthS') and abs(track['lengthS'] - length) <= LENGTH_OFF_S
            for track, length in zip(disc, lengths))]

    def disc_of(self, song, shown=None):
        """The owner's disc that has this song, at its place, or None. The one shown, if it has it."""
        key = title_key(song)
        if key != self.current:
            self.previous, self.current = self.current, key
        found = []
        for cd, disc in self.discs:
            for at, track in enumerate(disc):
                if title_key(track) == key and is_by(song['artist'], track['artist']):
                    is_shown = bool(shown) and shown['tracks'] == disc
                    found.append(((is_shown,) + self.likeness(cd, disc, at, song), cd, disc, at))
                    break
        if not found:
            return None
        _, cd, disc, at = max(found, key=lambda one: one[0])
        return disc_at(cd, disc, at)

    def likeness(self, cd, disc, at, song):
        """The disc where the song heard before this one comes before it; then Shazam's album; then an album over a box."""
        follows = at > 0 and title_key(disc[at - 1]) == self.previous
        return follows, plain(cd['title']) == plain(song.get('album') or ''), -len(cd['discs'])
