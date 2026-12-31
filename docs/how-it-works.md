# How HK works

HK is one remote with several faces. They all show the same song, volume and lyrics, whichever device plays.

## The faces

| Name   | What it is                                       | Code                 |
| ------ | ------------------------------------------------ | -------------------- |
| hk/web | The site in a browser on a computer              | `src/`               |
| hk/ios | The same site, from the iPhone's home screen     | `src/`               |
| hk/pi  | The same site on the Pi's touchscreen, `?screen` | `src/Screen.tsx`     |
| hk/mac | The Mac's menu bar app                           | `mac/Sources/HKMenu` |

## The parts

```
 hk/web  hk/ios  hk/pi  hk/mac
    │       │      │      │
    ├───────┴──────┴──────┴──▶ Spotify, LRCLIB   (directly, on a device signed in to Spotify)
    │
    └──HTTPS, Tailscale Funnel──▶ agent, on the Pi (hk-agent, port 8787)
                                    ├──▶ Spotify, LRCLIB, Genius, Deezer, YouTube
                                    ├──▶ the amp (TCP) and the Hue bridge
                                    ├──▶ go-librespot, Volumio's Spotify player (port 9879)
                                    └──▶ meter.py, the CD player and the sound levels (hk-meter, port 8097)
```

- **The site** is static files on Vercel, plus two functions: `/api/gear` (the private gear list, in Redis) and
  `/api/heard` (asks Shazam for a CD's song).
- **The agent** (`agent/`) is the only part that can reach the amp and the lights. It also keeps one Spotify login for the
  devices that have none, and passes on what the CD player does. Every call needs its token.
- **The Pi's services** (`screen/`) play a CD, name its songs and measure the sound. hk/pi, which runs on the same Pi, asks
  them directly; the others go through the agent. [How the CD player works](cd-player.md).
- **The player without Volumio** (`pi/`) is being tested on a second SD card: Raspberry Pi OS with go-librespot, AirPlay, the
  parts above and the screen, all from `pi/install.sh`. `hk-boot` sets the volume at each start, before anything can play.
  `pi/check.sh` says how it is doing. Its settings are in `/etc/default/hk` on the Pi.

## What happens when something changes

Say you skip a song on the phone:

1. Spotify tells every player signed in to your account, Volumio's too, even when the music plays elsewhere.
2. The agent listens to that player (`agent/src/follow.ts`) and hears of it. It listens to `meter.py` the same way, for
   the CD player.
3. Each HK keeps one call open to the agent, `GET /changes`. The agent writes one line on it
   (`agent/src/changes.ts`):

   ```
   data: {"follows": ["playback", "heard", "delay"], "changed": ["playback"]}
   ```

4. Each HK reads what changed, and shows it. The line only says that something changed: the song itself always comes from
   the usual read.

It takes under a second. `changed` can name:

| Word       | What changed                                                                          | Said by                    |
| ---------- | ------------------------------------------------------------------------------------- | -------------------------- |
| `playback` | Song, play or pause, place in the song, volume, device, a like made through the agent | go-librespot, or the agent |
| `heard`    | The CD: song, play or pause, volume, charging                                         | `meter.py`                 |
| `delay`    | Lyrics moved by hand on one HK                                                        | The agent                  |

What Volumio's player does itself, it says before Spotify knows. The agent then tells every HK twice: at once, and 2
seconds later.

## When the agent cannot tell

`follows` lists what the agent hears of at the moment. An HK asks by itself for anything that is not in it, as often as
it did before there was a stream:

| Case                                                      | What happens                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------- |
| Volumio's player is stopped, or on someone else's account | `playback` leaves `follows`. The agent tries again within a minute        |
| The meter service is stopped, or there is none            | `heard` leaves `follows`                                                  |
| The line is cut, or says nothing for 35 seconds           | The HK connects again, after 2 seconds, then less and less often          |
| The agent has no such stream (an older one)               | The HK asks by itself, and looks for the stream again 10 minutes later    |
| The page is hidden, or the Mac slept                      | The line is closed, and opened again with a fresh read when it comes back |

Without a word from the agent, the site reads every 2 seconds, hk/pi every 15 while nothing plays, and hk/mac every 20,
or every 3 while its panel is on screen. With it, each reads once a minute, in case a word got lost.

## Where each part runs, and how it is updated

| Part               | Runs on               | Updated by                                                                        |
| ------------------ | --------------------- | --------------------------------------------------------------------------------- |
| Site and functions | Vercel                | A push to `main`. Open pages reload by themselves within 15 minutes               |
| Agent              | The Pi, `hk-agent`    | A push that touches `agent/` builds it, then "fetch latest build" in the settings |
| Pi's services      | The Pi, `~/hk-screen` | `screen/install-pi.sh`                                                            |
| hk/mac             | The Mac               | `mac/build.sh --open`                                                             |

## When something looks wrong

| What you see                  | Where to look                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------- |
| Changes show late, everywhere | The line below: is `playback` in `follows`? If not, is Volumio on your account? |
| Changes show late, on one HK  | Reload it: it may run an older version                                          |
| Nothing from the agent        | On the Pi: `systemctl status hk-agent`, then `journalctl -u hk-agent -f`        |
| The CD is not seen            | [The CD player's own list](cd-player.md)                                        |

To watch the stream, on the Pi:

```sh
curl -N -H "authorization: Bearer $(sed -n 's/^AGENT_TOKEN=//p' ~/hk-agent/.env)" http://127.0.0.1:8787/changes
```
