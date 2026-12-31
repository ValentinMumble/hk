# How the CD player works

A teenage engineering [EP/BC-1](https://teenage.engineering/guides/bc-1) is plugged into the Pi by USB. The Pi plays its
sound on the living room speakers, finds out which song is on, and shows it in HK with its lyrics.

The player only gives two things over USB: its sound, and a way to press its keys (MIDI). It does not say which disc is
in, which track plays, or how full its battery is. The rest is worked out on the Pi.

## Using it

- **Play a CD**: switch the player on and press play. The CD takes over from whatever the Pi was playing.
- **Go back to Spotify**: start a song, on the Pi or on any other device. The CD stops by itself. HK's "spotify" key stops
  it too ("Back to Spotify" in the Mac's output menu).
- **Wrong song shown**: tap "recheck". The name goes, and the Pi listens again (about 10 seconds).
- **Disc not known**: "pick cd" takes the place of "tracks". Tap the cover of the one that plays: the song, the next one
  and the track list show at once. Wrong disc: "another cd", at the end of its track list (the Mac lists names, not covers).
- **Like a song**: tap the heart, or the title. HK looks for the song on Spotify and likes it there. The key stays grey when
  Spotify does not have it.
- **See the album in Spotify**: tap its name. When HK does not find it there, a search for it opens. Not on the Pi's
  screen, which has no Spotify app.
- **Lyrics out of step**: tap the line being sung. The lyrics follow from there on every HK, whatever Shazam says next,
  until the next song.
- **See the next song and the track list**: HK shows the next song, and "tracks" opens the whole list. Tap a song to play
  it. Only for the CDs of your Discogs collection.
- **Charge it**: tap "charge" in HK (the bolt key on the Mac). It lights orange, and stops at the next tap or after 3 hours.
- **See the battery**: switch the player off and press play while it charges. Its level bars show it.

## The parts

```
 EP/BC-1 ◀──USB──▶ Pi
   sound │                                             keys, USB power
         ├──▶ cd.py ──▶ Volumio's output ──▶ speakers         ▲
         │    (hk_cd plugin)                                  │
         │         │ volume                                   │
         │         └──────────────▶ meter.py ─────────────────┘
         │                          (hk-meter service, port 8097)
         │                             ▲    ▲         ▲
         └──▶ hear.py ──song, position─┘    │         │
              (hk-hear service)       Pi's screen   agent ◀── iPhone, Mac
                   │
                   └──8 s of sound──▶ hk.vumble.dev/api/heard ──▶ Shazam
```

| Part                       | What it does                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `screen/hear/cd.conf`      | Shares the player's sound, so two programs can read it at once                         |
| `screen/cd/`               | The `hk_cd` Volumio plugin. `cd.py` plays the sound, `index.js` decides who plays      |
| `screen/hear/hear.py`      | The `hk-hear` service. Names the track, and tells playing from paused                  |
| `screen/meter/meter.py`    | The `hk-meter` service. Keeps the state HK reads, presses the keys, switches the power |
| `screen/hear/cds.py`       | Finds the disc and the next song in the track lists of your CDs                        |
| `screen/hear/fetch_cds.py` | Gets those track lists from Discogs, once a day                                        |
| `api/heard.py`             | Asks Shazam. It runs on Vercel, because it needs a newer Python than the Pi has        |

`hk_meter`, the other Volumio plugin, is not part of this: it only feeds the L and R bars. All of it is installed by
`screen/install-pi.sh` ([setup step 8](../README.md#8-the-pis-touchscreen-optional)).

## What happens when a CD starts

1. `cd.py` hears sound and tells the plugin. The plugin stops the player that had the speakers, then lets the CD through.
   The sound that came meanwhile is kept, so the track does not lose its start.
2. `hear.py` sends 8 seconds of sound to Shazam, which gives the title, artist, album, cover and the position in the song.
   It asks again every 30 seconds, or 10 seconds after an answer with no song or a failed call (every minute after three
   failed in a row).
3. HK reads the song from `meter.py`, on the Pi's screen directly and elsewhere through the agent. It finds the lyrics
   on LRCLIB, those of the recording as long as the track on the sleeve, and follows them from the song's position.

When Spotify starts on the Pi, the plugin stops the CD before the first note. A paused song that is resumed gives no
warning: Spotify finds the speakers taken and only says so in its log, so the plugin reads that log, stops the CD and has
Spotify resume. When Spotify starts on another device, the page on the Pi's screen sees it and tells `meter.py`, which
presses stop: this takes 2 or 3 seconds, and needs that screen.

The player sends pure silence when it is paused, stopped or between two tracks. That is how the Pi knows, and why a new
track is named again after each gap. The CD gives the speakers back after 4 seconds of silence, and leaves HK's view
after 10 minutes, or as soon as the player is switched off.

The sound stays as it is on the disc (44.1 kHz, 16 bit) up to Volumio's output. Only the copy sent to Shazam is reduced.
The volume keys on the CD view change Volumio's volume: the player's own level knob does nothing over USB.

## The next song and the track list

Shazam names a song, not a disc, and the player does not say which one is in. So the Pi looks for the song in the track
lists of your CDs and takes the track after it. When several of your CDs have the song, it takes the one where the song
heard before comes just before, then the album Shazam names. A CD that is not in the collection, the last track of a disc
and an unknown track show no next song. A disc of yours shows with its own cover and titles, from Discogs.

The next song shows before Shazam has heard it: as soon as one ends, or a key is pressed. The Pi knows a song ends from
the silence after it, near the length printed on the sleeve, or from that length alone when songs run into each other. A
song cut short, with less than 2 seconds of silence, means a key of the player: the Pi takes it for "next".

Shazam checks about 10 seconds later. A song it does not know, or knows by another name, stays; another song of your
CDs takes its place. A song of none of your CDs is left out, as it is most often a sample in the one that plays, unless
Shazam names the same one three times in a row. Once the disc has told a next song that Shazam then named too, even that
does not take the disc away: only another disc does, or "recheck". Titles are compared without spaces, accents and notes
such as "(From a film)" or "(2011 Remaster)". A remix or a live take named by mistake does not move the song, as its times
are not the disc's.

## A disc Shazam does not know

The Pi counts the songs from the start of the disc, by the silences between them, and measures each one. So a CD picked by
hand opens on the right track, at the right place. Songs that run into each other, or a pause of less than 4 seconds on
the player itself, can put that count off: Shazam corrects it when it names a song.

When a song ends with the disc still unknown, the Pi compares its length with the first songs of your CDs, 3 seconds
apart at most. One CD fits: its next song shows, until Shazam or the next length says otherwise. Several fit: they come
first in "pick cd". One song is rarely enough to tell a CD from the others, two nearly always are. A song that was
skipped does not count.

## Playing a song from the list

Tapping a song in the list presses next or previous as many times as it takes: the player knows no other way. When the
song is named, the Pi checks that it is the right one, and presses again if not.

The Pi gets the lists from Discogs every night at 4 (`hk-cds.timer`), and only asks for the CDs it does not have yet. A
new CD shows the next time the player is switched on. It needs `DISCOGS_TOKEN`, a personal token from Discogs' developer
settings, in `agent/.env`. To look for new CDs right away, on the Pi:

```bash
sudo systemctl start hk-cds
```

## Power and battery

Plugged in all day, the battery would stay full, which wears it. The player can send its sound with no USB power, so the
Pi leaves that power off and the player runs on its battery (about 6 hours, says its guide).

`meter.py` checks every 10 seconds. The USB ports have power when:

- the CD player charges,
- or something else than the CD player is plugged in,
- or nothing is plugged in and the power was still on, for what comes next.

A charge that ends always cuts the power, unless something else is plugged in.

Good to know:

- A Pi 3 has one switch for its four USB ports, so they are all on or all off. On another Pi the power stays on and the
  charge key does not show.
- **With the power off, the Pi does not see a new device that needs it**, such as a USB microphone. Tap "charge" first:
  once the Pi sees the device, the power stays on for as long as it is plugged in, and the CD player charges with it.
- With the power off, a player that is switched off looks unplugged. That is why the charge key is there either way.
- 3 hours is about three quarters of a full charge. This is an estimate: 2000 mAh, at the 500 mA a USB port gives.
- After 5 minutes stopped, the player switches itself off.

## When something is wrong

On the Pi:

```bash
curl -s http://127.0.0.1:8097/heard      # what HK is told: song, playing, volume, charging
ls /proc/asound | grep BC1               # prints BC1 when the Pi sees the player
systemctl status hk-meter hk-hear
journalctl -u hk-hear -n 20              # the songs named, and failed Shazam calls
journalctl -u volumio | grep hk_cd       # who took the speakers
journalctl -u hk-cds -n 5                # the last look at Discogs
```

| What you see                             | Likely reason                                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| "The CD player is off..."                | It switched itself off, or its battery is empty: tap charge                                                    |
| Sound, but "unknown track"               | Shazam does not know it, or the passage is too quiet. It tries again every 10 seconds, or tap "pick cd"        |
| The wrong album                          | Shazam names the song, not the disc, and may pick a compilation                                                |
| The wrong song, or the last one still    | Tap "recheck". "Previous" pressed on the player itself is taken for "next" until Shazam names the song         |
| No next song                             | The CD is not in your Discogs collection, the song has no name yet, or it is the last track                    |
| "pick cd" lists nothing                  | The Pi has no track lists yet: see `hk-cds` above, or the agent is older than the app: "fetch latest build"    |
| Song shown, but no sound                 | The `hk_cd` plugin is off in Volumio, or the volume is at 0                                                    |
| No charge key                            | Something else is on the USB ports, it is not a Pi 3, or the agent is older than the app: "fetch latest build" |
| The player is on, but HK does not see it | The Pi's USB controller is stuck: when `dmesg` says nothing new as you plug the player in, restart the Pi      |
| The power is stuck on or off             | `sudo systemctl restart hk-meter` turns it on, then decides again within 10 seconds                            |

## Addresses

The agent passes these on to `meter.py`, with the usual `Authorization: Bearer <AGENT_TOKEN>`:

| Method | Path                 | Does                                                                                                      |
| ------ | -------------------- | --------------------------------------------------------------------------------------------------------- |
| GET    | `/changes`           | A stream that says when the answer of `/heard` changes, so that HK's agent need not ask every few seconds |
| GET    | `/heard`             | `heard` (song, position, playing, volume) and `isCharging`, null when the Pi cannot switch the power      |
| POST   | `/cd/<key>`          | `play` (also pauses), `stop`, `next`, `previous`, `recheck`, `charge` (also stops it)                     |
| POST   | `/cd/track/<n>`      | Plays that track of a known disc, from 0                                                                  |
| GET    | `/cds`               | Your CDs, the likely ones first, with their ids                                                           |
| POST   | `/cd/disc/<id>`      | Says which disc plays                                                                                     |
| POST   | `/cd/volume/<0-100>` | Volumio's volume, while the plugin plays the CD                                                           |

The agent itself keeps how far a song's lyrics were moved, at `/lyrics/delay`.
