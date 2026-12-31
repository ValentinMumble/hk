# 🔉 HK

A phone remote for the living room: Spotify, a Harman Kardon amplifier, Philips Hue lights, and the lyrics of the song
that plays. It is a web app you add to your iPhone home screen, plus a small agent that runs at home, for example on a
Raspberry Pi.

<table>
  <tr>
    <td><img src="docs/screenshots/spotify.png" width="200" alt="Spotify tab: the cover as a turning disc, red counters, play keys and a volume knob" /></td>
    <td><img src="docs/screenshots/lyrics.png" width="200" alt="Lyrics tab: the words of the current song" /></td>
    <td><img src="docs/screenshots/hue.png" width="200" alt="Hue tab: lamps, colour keys, colour wheel and brightness" /></td>
    <td><img src="docs/screenshots/hk.png" width="200" alt="HK tab: inputs, volume, mute and power" /></td>
  </tr>
</table>

The screenshots come from the agent's mock mode, which fakes every device.

## What it does

- **Spotify**: the cover is a disc that turns while the song plays, and is changed as if by hand for the next one. Tap it to play or pause, tap twice to like the song, turn it with a finger to move in the song.
  The radio key queues songs like the current one, and the lists key opens your playlists, Liked Songs first. A knob
  sets the volume, and the device's name beside the artist picks another one. The L and R bars only play along: Spotify does not
  share the sound's level (on the Pi's touchscreen they show the real levels of what the Pi plays).
- **Video clip**: the camera key plays the song's clip from YouTube, muted and where the song is, without the parts with no
  music that [SponsorBlock](https://sponsor.ajay.app) lists (CC BY-NC-SA 4.0). It is looked for while the song plays, so the
  key is off when there is none. It needs the agent.
- **Lyrics**: the words of the current song. When [LRCLIB](https://lrclib.net) has them time-coded, the line being sung
  lights up and stays in the middle of the screen; two buttons move lines that are out of step by a second, for that song
  only and on every HK at once. They load as soon as the song changes, so they are ready when you
  open the tab.
- **Hue**: tap a lamp to switch it on or off, hold it to colour that lamp alone. The scenes saved in the Hue app, colour
  swatches, a colour wheel, the brightness and an "all off" key. Only there once a bridge is added in the settings.
- **HK**: the amp's inputs, volume, mute and power, with an online dot.
- **Pi touchscreen**: on a Volumio Pi's 800x480 screen, the player and the lyrics side by side (`?screen`), with real
  L and R levels, and the screen kept on while a song plays. It looks for a new deploy every 15 minutes and reloads into
  it when nobody touches it. See setup step 8.
- **CD player**: a teenage engineering EP/BC-1 on the Pi's USB takes the player's place while Spotify plays nothing, on
  the web, the Pi's screen and the Mac: cover, time, synced lyrics, and its play, stop, previous and next keys. Its
  sound goes to Volumio's output through a small plugin (`screen/cd`), with its volume on the same view. Its tracks are
  named by Shazam through `api/heard.py` ([ShazamIO](https://github.com/shazamio/ShazamIO), owner only). A USB
  microphone works too, for the names only. The player plays on its own battery: a Pi 3 with nothing else on its USB
  ports cuts their power, and the Charge key charges it, for 3 hours at most. Spotify starting stops the CD. A
  key names a song again, and the CDs of a Discogs collection show their next song and their track list, to pick a song
  from. A CD Shazam does not know is picked by its cover, a heart likes its songs on Spotify, and its album's name opens
  the album there. [How it works](docs/cd-player.md).
- **Gear** (owner only): a key beside the settings opens a private list of the owner's sound gear, with photos, sorted
  by date, name or type, each piece markable as sold. A form adds, changes and removes them, and cuts a photo out of its
  plain background. The list and the photos live only in Redis, behind the owner key.

Swipe left or right to change tabs (arrow keys on a computer). Added to the iPhone home screen, it opens full screen like
a native app, and at once: a service worker (`sw/sw.js`) keeps the app on the phone, and it reloads into a new deploy
by itself. It looks like Teenage Engineering's EP/BC-1 CD player, light or dark with the system. Its main dark
colours come from the author's Usage page, shared with Tillroll, Chords and Flightdown (the script in `index.html`, remove
it to keep your own).

## How it works

```
phone ──HTTPS──▶ web app (static, for example https://hk.vumble.dev)
                      │
                      │ fetch + bearer token
                      ▼
            agent URL (Tailscale Funnel, or any HTTPS tunnel)
                      │
                      ▼
          agent/ (Node, at home) ──TCP 10025──▶ Harman Kardon amp
                                 ──HTTPS─────▶ Hue bridge
                                 ──HTTPS─────▶ Spotify, LRCLIB and Genius APIs
```

The amp only speaks a raw TCP protocol on the local network, and the Hue bridge only answers there too, so one small
process has to run at home. Everything else is a static web page.

Spotify and the lyrics can do without the agent: sign in to Spotify on the phone (see
[Connect Spotify](#5-connect-spotify-optional)) and the web app asks Spotify and LRCLIB itself. Song radio, and lyrics
from Genius, still come from the agent. With no agent set, only the Spotify and Lyrics tabs show.

With an agent on a Volumio Pi, every open HK is told when something changes, in about a second, instead of asking every few
seconds. [How it all works](docs/how-it-works.md), part by part.

The web app keeps the agent URL and its token in your browser and talks straight to your agent. A hosted copy runs at
https://hk.vumble.dev and you are welcome to use it: no server of mine sees your token or your requests. You can also
deploy your own copy (see [Development](#development)).

## What you need

For Spotify and the lyrics alone, a Spotify Premium account and your own Spotify developer app are enough. For the rest:

- An always-on machine on your home network that runs Node 14.13 or newer. A Raspberry Pi is plenty: mine runs on the
  Pi of a [Volumio](https://volumio.com) music player.
- A Harman Kardon amplifier that speaks the network protocol of the AVR 3700 (TCP port 10025). It is only tested with
  the AVR 3700; other Harman Kardon receivers of the same years may work.
- A way to give the agent an HTTPS URL, because the web app is served over HTTPS and browsers block calls from an
  HTTPS page to a plain `http://` address. [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) is free and the
  install script can set it up.
- Optional: a Philips Hue bridge, for the lights.
- Optional: Spotify Premium and your own Spotify developer app, for the Spotify tab.
- Optional: a Genius API token, to find lyrics that LRCLIB does not have.

## Setup

### 1. Configure the agent

```bash
git clone https://github.com/ValentinMumble/hk.git
cd hk/agent
cp .env.dist .env
```

Fill `agent/.env`. Every setting is explained in [`.env.dist`](agent/.env.dist). The required ones:

| Setting       | What                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------- |
| `AGENT_TOKEN` | The shared secret the app sends. It is the only protection, so make it long: `openssl rand -hex 24` |
| `HK_IP`       | The amp's IP address on your network                                                                |

To try it on your computer first: `npm install && npm run build && npm start`.

### 2. Install it on a Raspberry Pi

From your computer, with SSH access to the Pi (`ssh-copy-id user@host` once):

```bash
agent/deploy/install-pi.sh volumio@volumio.local
```

It builds the agent on your computer, copies it with your `.env` to `~/hk-agent` on the Pi, and installs a systemd
service (`hk-agent`) that starts at boot and restarts after a crash. It asks for the Pi's sudo password once, then checks
that the agent answers. It is safe to run again after any change, and it is all you need after a fresh flash.

The script picks a Node for the Pi (`agent/deploy/pick-node.sh`): a private copy under `~/hk-agent/node` when an
official Node build runs on the Pi's system, otherwise the system Node. Older systems such as Raspbian Buster (Volumio 3)
cannot run Node 18 or newer, so there the agent runs on the system's Node 14.

On the Pi: `systemctl status hk-agent` and `journalctl -u hk-agent -f`.

On a Mac, `agent/deploy/dev.vumble.hk-agent.plist` is a launchd equivalent of the service (edit its paths first).

### 3. Give the agent an HTTPS URL

With [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) you get a public HTTPS URL with a real certificate and no
port forwarding.

In one go: create a reusable auth key in the Tailscale admin console (Settings, then Keys), add it to `agent/.env` as
`TS_AUTHKEY`, and run the install script again. It installs Tailscale on the Pi, names the machine `TS_HOSTNAME`
(default `hk`) and opens the Funnel. The first time, Tailscale may ask you to enable Funnel for your tailnet. Your agent
URL is then `https://hk.<your-tailnet>.ts.net`.

By hand, on the Pi:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --hostname hk
sudo tailscale funnel --bg 8787
tailscale funnel status            # shows the public URL
```

After a reflash, remove the old machine in the Tailscale admin console before installing again, otherwise the new one
gets a `-1` suffix and the URL changes. Any other tunnel works too (Cloudflare Tunnel, ngrok): the app only needs a URL.

### 4. Open the app

Open your own copy and enter the agent URL and the owner key, which is the agent's `AGENT_TOKEN`. A copy built with
`VITE_AGENT_URL` already knows its agent and only asks for the key. https://hk.vumble.dev is built for mine: paste a setup
link there to use yours.

To make a setup link, put the agent URL in `agent/.env` as `AGENT_URL` and run
`agent/deploy/phone-link.sh` on a Mac. It copies a setup link to the clipboard, which holds the URL and the token. Paste
it in Safari on the phone (Universal Clipboard works from the Mac), then use Share, Add to Home Screen.

The home-screen app keeps its own storage, separate from Safari. If it asks for the settings again, paste the same link
into the owner key field. A copy that knows its agent also takes `https://<your copy>/#owner=<key>`.

### 5. Connect Spotify (optional)

1. Create an app in the [Spotify developer dashboard](https://developer.spotify.com/dashboard). Add the web app's
   address as a redirect URI: `https://hk.vumble.dev/` (or your own copy's address), plus `http://127.0.0.1:5181/` for
   development.
2. Put its client ID and secret in `agent/.env` as `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`, then run the
   install script again.
3. Tap "Connect Spotify" in the app and approve.

**Without the agent:** do step 1, then paste the client ID in the app's settings (an agent gives it by itself) and tap
"Sign in to Spotify". No secret is needed, and the login stays on that device.

Otherwise, the agent keeps one Spotify session for every phone and computer (in `spotify.json` next to `dist/` on the Pi) and
refreshes it by itself: you log in once from any browser and every app just asks the agent. After a fresh flash of the Pi, connect again.

`SPOTIFY_DEFAULT_DEVICE` is the Spotify Connect device the agent wakes up when nothing is playing anywhere. Playback
control through the Spotify API needs Premium.

Song radio needs no key: the agent asks Deezer for songs by the artist and similar ones (Spotify stopped giving
recommendations to apps in development mode in November 2024), keeps at most two songs per artist, finds them on Spotify
and adds up to 20 of them to the queue, after the song that is playing.

### 6. Hue lights (optional)

In the app's settings (on the HK tab), tap "add a bridge", then press the button on the bridge within 30 seconds. The agent
finds the bridge by itself and keeps its key in `hue.json` next to `dist/`. The Hue tab only
shows with a bridge; "remove" in the same place takes it out.

### 7. Lyrics

The Lyrics tab works without any setup. Its words come from [LRCLIB](https://lrclib.net), an open lyrics database that
needs no key. Time-coded lines are only used when LRCLIB has them for a recording of the same length (within 3 seconds),
otherwise the plain words show.

For songs LRCLIB does not know, the agent can ask Genius too: create an API client at https://genius.com/api-clients and
put its client access token in `agent/.env` as `GENIUS_TOKEN`. Genius has no time-coded lines.

Lyrics only show when the source has a song with the same artist and title, so an unknown song shows nothing rather than
another song's words.

### 8. The Pi's touchscreen (optional)

For a Volumio Pi with the Touch Display plugin, once the agent is installed:

```sh
screen/install-pi.sh volumio@volumio.local
```

It points the screen at `hk.vumble.dev/?screen` with the agent's URL and key, installs the `hk-meter` service and the
`hk_meter` Volumio plugin, which copies the sound Volumio plays to it for the L and R bars, and the `hk-hear` service,
which listens to the CD player, or to the first USB microphone it finds while nothing plays. The `hk_cd` plugin plays the
CD: whatever starts last has the speakers, and turning it off in Volumio leaves only the names and the keys. The script
asks the sudo password once. The top of the script says how to undo it.

To stop using the screen, turn off the Touch Display plugin in Volumio: HK's page goes with it, restarts included, and
the installer leaves it off. The CD player keeps working in the web and Mac apps.

### 9. The Pi without Volumio (being tested)

`pi/install.sh` turns a fresh Raspberry Pi OS Lite into the player itself: Spotify Connect, AirPlay, the agent and HK on
the touchscreen. The volume from HK, one player at a time and the CD's sound are not there yet, so keep Volumio's card.

```sh
pi/install.sh volumio@volumio.local
```

## Updating the agent

Every push to `main` that touches `agent/` runs `.github/workflows/agent-release.yml`: it tests and builds the agent and
publishes `agent-dist.tar.gz` as the GitHub release tagged `latest`. In the app, Settings (on the HK tab), then "fetch
latest build", makes the agent download that release, swap its `dist/` folder and restart. The previous build stays on
the Pi as `dist.previous`.

The same settings have "restart player" under Volumio (the Mac app has it in its speaker menu): it restarts Volumio
and its AirPlay receiver, for when Volumio stops answering or an AirPlay session stays stuck on "playing". Volumio already lets
its user run `systemctl` through sudo, so it needs no setup.

The agent updates from `GITHUB_REPO` (default `ValentinMumble/hk`). It runs whatever that repository releases, so point
it at a repository you trust, such as your own fork. A private repository also needs `GITHUB_TOKEN`, a fine-grained token
with read access to its contents.

## Development

```bash
npm install
npm run dev               # web app on http://127.0.0.1:5181
cd agent && npm run mock  # agent with fake devices on :8787, token "mock"
```

Then open `http://127.0.0.1:5181/#agent=http://localhost:8787&token=mock`. The dev server uses `127.0.0.1` rather than
`localhost` because Spotify only accepts that form as a local redirect address. It runs on plain HTTP, so it can also
talk to a real agent on your network directly.

Other commands: `npm run build` (type check and build into `dist/`), `npm run format` (`npm run format:mac` for the Mac app, with the swift-format that comes with Xcode), and `npm test`, which runs
the web app's tests and the agent's (a fake amp checks the TCP protocol, no hardware needed).

| Path     | What                                                                       |
| -------- | -------------------------------------------------------------------------- |
| `src/`   | The web app: Vite, React and TypeScript, no UI library                     |
| `agent/` | The home service: Node 14.13 or newer, TypeScript, no runtime dependencies |
| `mac/`   | The Mac menu bar remote: SwiftUI, no dependencies                          |
| `api/`   | Two Vercel functions: `/api/gear` and `/api/heard` (names a CD's songs)    |

To deploy your own copy of the web app, import the repository in [Vercel](https://vercel.com) (framework preset Vite,
root directory `/`). Its two functions need `OWNER_KEY` (the agent's token), and `/api/gear` also `KV_REST_API_URL` and
`KV_REST_API_TOKEN` (an Upstash Redis); without them the gear key stays hidden and CDs get no names. Set `VITE_AGENT_URL` to your agent's URL to be asked only for the owner key (the URL
is then readable in the page's code, the key never is). `.vercelignore` leaves `agent/` and `mac/` out.

## Mac menu bar app

`mac/` holds a small native remote for the Mac menu bar, with the same look and the same shared dark colours
(`mac/Sources/HKMenu/Theme.swift`): a click on its icon, a knob that points at the volume, opens a panel
with the disc (turn it to move in the song), the time, the lyrics, the play keys, the next song (a click lists the queue, or the CD's tracks) and a volume knob, then
the amp's volume, mute, power and inputs, and the Hue lights and scenes. Time-coded lyrics follow the song line by line (a click on
a line plays from there). A click on the amp's or the lights' title folds that part into a key (a folded part's device is
not checked), the lyrics and the player fold too, and the pin keeps the panel on screen in a floating window. The clip plays in a small
window of its own, above the others. It talks to
Spotify and LRCLIB directly once signed in, so the player works without the agent, and to the agent for the rest (amp,
lights, radio, Genius lyrics, Volumio restart). The output menu also shows the speakers on the Wi-Fi that Spotify does
not list: picking one opens Spotify, to connect it there. The playback is read when the agent says it changed (or, when
it cannot say, every 20 seconds, and every 3 while the panel is on screen), the amp inputs and Hue scenes when the app starts, and the rest only on a click. Beside the icon, the menu bar also shows the download speed and, when a
charger is plugged in, its wattage, read from the Mac itself every 5 seconds.

Build and install it in `~/Applications` (needs Xcode or its command line tools, macOS 26 or newer):

```bash
mac/build.sh --open
```

On first launch it asks for Spotify, the agent, or both:

- **Spotify**: add `http://127.0.0.1:9900/` to the redirect URIs of your [Spotify app](https://developer.spotify.com/dashboard),
  then sign in. The client ID comes from the agent, or paste it. Without this login, the agent's Spotify session is used.
- **Agent**: paste the setup link from `agent/deploy/phone-link.sh`, or the URL and the token.

The URL is kept in the app's settings, the token and the Spotify login in the login keychain. The gear button reopens these settings, with
"Open at login" and "Quit".

**Lyrics for a CD player** (optional): the microphone key at the top listens through the Mac's sound input, names the song with
Shazam and shows its lyrics, with Like adding it to your Spotify Liked Songs. Shazam does not say where the song is, so a click on the line being sung starts them; each
next track is heard again by itself and followed from its start. "Back to Spotify" in the output menu ends it. It goes
through a shortcut, since recognising music needs no setup there. In the Shortcuts app, make one named `HK Listen` with:

1. **Recognise Music**.
2. **Text**, holding three lines: the Shazam media's **Title**, **Artist** and **Artwork URL** (click the "Shazam Media"
   variable to pick each detail). Without a cover there, HK finds one on the iTunes search.
3. **Stop and Output**, with that text.

Run it once in Shortcuts to allow the microphone.

## Agent API

Every route needs `Authorization: Bearer <AGENT_TOKEN>`.

| Method | Path                      | Body                                              | Does                                                                                          |
| ------ | ------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| GET    | `/`                       |                                                   | Agent info: version, build, uptime, sources, what is configured                               |
| GET    | `/changes`                |                                                   | A stream that stays open and says what changed: `playback`, `heard` (the CD) or `delay`       |
| POST   | `/hk/<command>`           |                                                   | `on` `off` `sleep` `volume-up` `volume-down` `mute` `play` `pause` `next` `previous` `status` |
| POST   | `/hk/source`              | `{"source": "TV"}`                                | Select an input                                                                               |
| POST   | `/hue/pair`               |                                                   | Find the Hue bridge, wait for its button (30 s at most) and keep its key                      |
| POST   | `/hue/forget`             |                                                   | Remove the bridge                                                                             |
| GET    | `/hue/lights`             |                                                   | Every light with its state and colour                                                         |
| POST   | `/hue/all`                | `{"on"?, "color"?: "#hex", "brightness"?: 0-100}` | Every light at once; also `effect`, `alert` and `transition` (seconds)                        |
| POST   | `/hue/lights/<id>`        | same                                              | One light                                                                                     |
| POST   | `/hue/lights/<id>/toggle` |                                                   | Flip one light, returns `{on}`                                                                |
| GET    | `/hue/scenes`             |                                                   | The scenes saved on the bridge, with their room                                               |
| POST   | `/hue/scenes/<id>`        |                                                   | Recall a scene                                                                                |
| GET    | `/clip`                   | `?title=&artist=&lengthS=`                        | The song's video clip on YouTube, or `null`                                                   |
| GET    | `/lyrics`                 |                                                   | Lyrics of the current song, or of `?artist=&title=`                                           |
| GET    | `/lyrics/delay`           |                                                   | How far the lyrics were last moved by hand, and for which song                                |
| POST   | `/lyrics/delay`           | `{"id": "…", "delayS": 1.5}`                      | Move that song's lyrics on every HK                                                           |
| POST   | `/update`                 |                                                   | Install the latest release and restart                                                        |
| POST   | `/volumio/restart`        |                                                   | On Volumio, restart its player and AirPlay (a stuck AirPlay session blocks playback)          |

Spotify: `GET /spotify/state`, `devices`, `playlists`, `queue`, `search?q=`, `find?title=&artist=`, `auth-url?redirect=&state=`;
`POST /spotify/play {uri?|contextUri?}`, `pause`, `next`, `previous`, `seek {positionMs}`, `volume {percent}`,
`shuffle {state}`, `repeat {state}`, `transfer {deviceId, play}`, `like {trackId, saved}`, `queue {uri}`,
`radio {trackId}`,
`authorize {code, redirectUri}`, `logout`.

## Notes

- **Hue**: recent bridge firmware only answers over HTTPS with a self-signed certificate, which the agent accepts.
  Colours go to the bridge as CIE xy values; lights without colour only get on, off and brightness.
- **Amp**: it closes its network API after a while in standby, and `on` only works when network standby is enabled on
  the amp. `status` is the only command the amp answers, and the app uses it for the online dot.
- **Amp inputs**: `HK_SOURCES` lists the inputs shown as buttons, named as the amp names them: `Radio`, `TV`,
  `Cable Sat`, `Disc`, `Game`, `Aux`, `Network`, ...

## License

[MIT](LICENSE). The app icon is drawn in `design/app-icon.svg`; `sh design/render-icon.sh` renders it to `public/`.
