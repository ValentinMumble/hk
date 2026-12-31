import {timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer, type IncomingMessage} from 'node:http';
import {HK_COMMANDS, sendCommand} from './hk.js';
import {createChanges} from './changes.js';
import {createClips} from './clips.js';
import {followMeter, followPlayer} from './follow.js';
import {CD_KEYS, createHeard, METER} from './heard.js';
import {createHueBridge} from './hue.js';
import {createDeezer} from './deezer.js';
import {createLyrics} from './lyrics.js';
import {createMockDevices} from './mock.js';
import {createSpotify} from './spotify.js';
import {readBuild, update} from './update.js';
import {restartVolumio} from './volumio.js';
import type {Devices, HueState, LyricsDelay, PlaybackState} from './types.js';

const {
  PORT = '8787',
  AGENT_TOKEN = '',
  HK_IP = '',
  HK_SOURCES = 'TV,Radio,Cable Sat',
  HUE_FILE = 'hue.json',
  SPOTIFY_CLIENT_ID = '',
  SPOTIFY_CLIENT_SECRET = '',
  SPOTIFY_DEFAULT_DEVICE = '',
  SPOTIFY_TOKENS_FILE = 'spotify.json',
  GENIUS_TOKEN = '',
  GITHUB_REPO = 'ValentinMumble/hk',
  GITHUB_TOKEN = '',
  MOCK = '',
} = process.env;

const isMock = '1' === MOCK || 'true' === MOCK;
const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {version: string})
  .version;
const APP_DIR = new URL('..', import.meta.url).pathname;
const BUILD = readBuild(new URL('.', import.meta.url).pathname);
/** How the agent introduces itself to LRCLIB, which asks for it, and to Deezer. */
const USER_AGENT = `hk-agent/${VERSION} (https://github.com/ValentinMumble/hk)`;

if (!AGENT_TOKEN) {
  console.error('AGENT_TOKEN is required');
  process.exit(1);
}

if (!isMock && !HK_IP) {
  console.error('HK_IP is required (or set MOCK=1)');
  process.exit(1);
}

const devices: Devices = isMock
  ? createMockDevices()
  : {
      hk: {send: (command, para) => sendCommand(HK_IP, command, para)},
      bridge: createHueBridge({file: HUE_FILE}),
      spotify:
        SPOTIFY_CLIENT_ID && SPOTIFY_CLIENT_SECRET
          ? createSpotify({
              clientId: SPOTIFY_CLIENT_ID,
              clientSecret: SPOTIFY_CLIENT_SECRET,
              defaultDevice: SPOTIFY_DEFAULT_DEVICE || undefined,
              tokensFile: SPOTIFY_TOKENS_FILE,
              similarSongs: createDeezer(USER_AGENT).similarSongs,
            })
          : null,
      lyrics: createLyrics({
        geniusToken: GENIUS_TOKEN || null,
        userAgent: USER_AGENT,
      }),
      clips: createClips(),
      heard: createHeard(),
    };

/** Of the last song whose lyrics were moved: another song starts in step. */
let lyricsDelay: LyricsDelay = {id: null, delayS: 0};

const changes = createChanges();
changes.follow('delay', true);

if (isMock) {
  changes.follow('playback', true);
  changes.follow('heard', true);
} else {
  const {spotify} = devices;

  if (spotify) {
    followPlayer(spotify.account, {
      onChange: () => changes.tell('playback'),
      onFollowed: isFollowed => changes.follow('playback', isFollowed),
    });
  }
  followMeter(METER, {
    onChange: () => changes.tell('heard'),
    onFollowed: isFollowed => changes.follow('heard', isFollowed),
  });
}

const sources = HK_SOURCES.split(',')
  .map(source => source.trim())
  .filter(Boolean);

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400',
};

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const isAuthorized = (request: IncomingMessage): boolean => {
  const header = request.headers.authorization ?? '';
  const given = Buffer.from(header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '');
  const expected = Buffer.from(AGENT_TOKEN);

  return given.length === expected.length && timingSafeEqual(given, expected);
};

const readJson = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  let raw = '';

  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 10_000) throw new HttpError(413, 'Body too large');
  }

  if (!raw.trim()) return {};

  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
};

const toHueState = (body: Record<string, unknown>): HueState => ({
  ...('boolean' === typeof body.on ? {on: body.on} : {}),
  ...('string' === typeof body.color ? {color: body.color} : {}),
  ...('number' === typeof body.brightness ? {brightness: body.brightness} : {}),
  ...('colorloop' === body.effect || 'none' === body.effect ? {effect: body.effect} : {}),
  ...('select' === body.alert || 'lselect' === body.alert || 'none' === body.alert ? {alert: body.alert} : {}),
  ...('number' === typeof body.transition ? {transition: body.transition} : {}),
});

type Result = {status?: number; body?: unknown};

const REPEAT_STATES: PlaybackState['repeat'][] = ['off', 'track', 'context'];

const text = (value: unknown, name: string): string => {
  if ('string' !== typeof value || !value) throw new HttpError(400, `Missing ${name}`);

  return value;
};

const number = (value: unknown, name: string): number => {
  if ('number' !== typeof value || Number.isNaN(value)) throw new HttpError(400, `Missing ${name}`);

  return value;
};

const spotifyRoute = async (
  method: string,
  action: string | undefined,
  query: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
): Promise<Result> => {
  const spotify = devices.spotify;

  if (!spotify) throw new HttpError(404, 'Spotify is not configured on the agent');

  const done = async (promise: Promise<unknown>): Promise<Result> => {
    await promise;

    return {status: 204};
  };

  if ('GET' === method) {
    switch (action) {
      case 'auth-url':
        return {
          body: {url: spotify.authorizeUrl(text(query.get('redirect'), 'redirect'), text(query.get('state'), 'state'))},
        };
      case 'state':
        return {body: await spotify.state()};
      case 'devices':
        return {body: await spotify.devices()};
      case 'playlists':
        return {body: await spotify.playlists()};
      case 'queue':
        return {body: await spotify.queue()};
      case 'search':
        return {body: await spotify.search(text(query.get('q'), 'q'))};
      case 'find':
        return {
          body: await spotify.find({
            title: text(query.get('title'), 'title'),
            artist: text(query.get('artist'), 'artist'),
            album: query.get('album') || undefined,
          }),
        };
    }
  }

  if ('POST' === method) {
    switch (action) {
      case 'authorize': {
        const body = await readBody();

        return done(spotify.authorize(text(body.code, 'code'), text(body.redirectUri, 'redirectUri')));
      }
      case 'logout':
        spotify.logout();

        return {status: 204};
      case 'play': {
        const body = await readBody();

        return done(
          spotify.play({
            ...('string' === typeof body.uri ? {uri: body.uri} : {}),
            ...('string' === typeof body.contextUri ? {contextUri: body.contextUri} : {}),
          }),
        );
      }
      case 'pause':
        return done(spotify.pause());
      case 'next':
        return done(spotify.next());
      case 'previous':
        return done(spotify.previous());
      case 'seek':
        return done(spotify.seek(number((await readBody()).positionMs, 'positionMs')));
      case 'volume':
        return done(spotify.volume(number((await readBody()).percent, 'percent')));
      case 'shuffle':
        return done(spotify.shuffle(Boolean((await readBody()).state)));
      case 'repeat': {
        const state = (await readBody()).state as PlaybackState['repeat'];

        if (!REPEAT_STATES.includes(state)) throw new HttpError(400, 'state must be off, track or context');

        return done(spotify.repeat(state));
      }
      case 'transfer': {
        const body = await readBody();

        return done(spotify.transfer(text(body.deviceId, 'deviceId'), Boolean(body.play)));
      }
      case 'queue':
        return done(spotify.addToQueue(text((await readBody()).uri, 'uri')));
      case 'radio':
        return {body: {queued: await spotify.radio(text((await readBody()).trackId, 'trackId'))}};
      case 'like': {
        const body = await readBody();

        await spotify.like(text(body.trackId, 'trackId'), Boolean(body.saved));
        // Spotify's player hears of the songs, not of the hearts
        changes.tell('playback');

        return {status: 204};
      }
    }
  }

  throw new HttpError(404, `No Spotify route for ${method} ${action ?? ''}`);
};

const route = async (
  method: string,
  path: string,
  query: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
): Promise<Result> => {
  const segments = path.split('/').filter(Boolean);
  const [root, second, third, fourth] = segments;

  if ('GET' === method && 0 === segments.length) {
    return {
      body: {
        ok: true,
        mock: isMock,
        version: VERSION,
        build: BUILD,
        uptime: Math.round(process.uptime()),
        sources,
        hue: {configured: null !== devices.bridge.hue()},
        spotify: {configured: null !== devices.spotify, connected: devices.spotify?.connected() ?? false},
        lyrics: {configured: true, genius: Boolean(GENIUS_TOKEN) && !isMock},
      },
    };
  }

  if ('volumio' === root && 'POST' === method && 'restart' === second && 2 === segments.length) {
    if (!isMock) await restartVolumio();

    return {status: 204};
  }

  if ('lyrics' === root && 'GET' === method && 1 === segments.length) {
    let artist = query.get('artist') ?? '';
    let title = query.get('title') ?? '';
    let durationMs: number | undefined;
    let trackId: string | null = null;

    if (!artist || !title) {
      if (!devices.spotify) throw new HttpError(400, 'Pass artist and title, Spotify is not configured');

      const {track} = await devices.spotify.state();

      if (!track) throw new HttpError(404, 'Nothing is playing');

      artist = track.artists.split(',')[0].trim();
      title = track.name;
      durationMs = track.durationMs;
      trackId = track.id;
    }

    return {body: {trackId, ...(await devices.lyrics.lookup({artist, title, durationMs}))}};
  }

  if ('clip' === root && 'GET' === method && 1 === segments.length) {
    const lengthS = Number(query.get('lengthS')) || undefined;
    const song = {title: text(query.get('title'), 'title'), artist: text(query.get('artist'), 'artist'), lengthS};

    return {body: await devices.clips.find(song)};
  }

  if ('lyrics' === root && 'delay' === second && 2 === segments.length) {
    if ('GET' === method) return {body: lyricsDelay};

    if ('POST' === method) {
      const {id, delayS} = await readBody();
      if ('number' !== typeof delayS || !Number.isFinite(delayS)) throw new HttpError(400, 'delayS is a number');

      lyricsDelay = {id: text(id, 'id'), delayS};
      changes.tell('delay');

      return {status: 204};
    }
  }

  if ('heard' === root && 'GET' === method && 1 === segments.length) return {body: await devices.heard.read()};

  if ('cds' === root && 'GET' === method && 1 === segments.length) return {body: await devices.heard.discs()};

  if ('cd' === root && 'disc' === second && 'POST' === method && 3 === segments.length) {
    if (!/^\d+-\d+$/.test(segments[2])) throw new HttpError(400, 'Not the id of a disc');

    await devices.heard.press(`disc/${segments[2]}`);

    return {status: 204};
  }

  if ('cd' === root && 'volume' === second && 'POST' === method && 3 === segments.length) {
    const volume = Number(segments[2]);
    if (!Number.isInteger(volume) || volume < 0 || volume > 100) throw new HttpError(400, 'Volume goes from 0 to 100');

    await devices.heard.setVolume(volume);

    return {status: 204};
  }

  if ('cd' === root && 'track' === second && 'POST' === method && 3 === segments.length) {
    if (!/^\d{1,2}$/.test(segments[2])) throw new HttpError(400, 'Tracks go from 0 to 99');

    await devices.heard.press(`track/${segments[2]}`);

    return {status: 204};
  }

  if ('cd' === root && 'POST' === method && 2 === segments.length) {
    if (!CD_KEYS.includes(second)) throw new HttpError(404, `Unknown CD key: ${second}`);

    await devices.heard.press(second);

    return {status: 204};
  }

  if ('spotify' === root && segments.length <= 2) return spotifyRoute(method, second, query, readBody);

  if ('update' === root && 'POST' === method && 1 === segments.length) {
    if (isMock) throw new HttpError(400, 'Not in mock mode');

    const build = await update({repo: GITHUB_REPO, token: GITHUB_TOKEN || undefined, appDir: APP_DIR});
    console.log(`updated to ${build.sha} (${build.date}), restarting`);
    setTimeout(() => process.exit(0), 500);

    return {body: build};
  }

  if ('hk' === root && 'POST' === method && 2 === segments.length) {
    if (!(second in HK_COMMANDS)) throw new HttpError(404, `Unknown HK command: ${second}`);

    const para = 'source' === second ? String((await readBody()).source ?? '') : '';

    if ('source' === second && !para) throw new HttpError(400, 'Missing source');

    const response = await devices.hk.send(second, para);

    return undefined === response ? {status: 204} : {body: {response}};
  }

  if ('hue' === root) {
    if ('POST' === method && 2 === segments.length && 'pair' === second) {
      await devices.bridge.pair();

      return {status: 204};
    }

    if ('POST' === method && 2 === segments.length && 'forget' === second) {
      devices.bridge.forget();

      return {status: 204};
    }

    const hue = devices.bridge.hue();

    if (!hue) throw new HttpError(404, 'No Hue bridge: add one in the settings');

    if ('GET' === method && 'lights' === second && 2 === segments.length) return {body: await hue.lights()};
    if ('GET' === method && 'scenes' === second && 2 === segments.length) return {body: await hue.scenes()};

    if ('POST' === method && 'scenes' === second && 3 === segments.length) {
      await hue.recallScene(third);

      return {status: 204};
    }

    if ('POST' === method && 'all' === second && 2 === segments.length) {
      await hue.setAll(toHueState(await readBody()));

      return {status: 204};
    }

    if ('POST' === method && 'lights' === second && 4 === segments.length && 'toggle' === fourth) {
      return {body: {on: await hue.toggle(third)}};
    }

    if ('POST' === method && 'lights' === second && 3 === segments.length) {
      await hue.setLight(third, toHueState(await readBody()));

      return {status: 204};
    }
  }

  throw new HttpError(404, `No route for ${method} ${path}`);
};

const server = createServer(async (request, response) => {
  const startedAt = Date.now();
  const method = request.method ?? 'GET';
  const url = new URL(request.url ?? '/', 'http://agent');
  const path = url.pathname;

  const log = (status: number) => console.log(`${method} ${path} ${status} ${Date.now() - startedAt}ms`);
  const send = (status: number, body?: unknown) => {
    const payload = undefined === body ? undefined : JSON.stringify(body);
    response.writeHead(status, {...CORS_HEADERS, ...(payload ? {'content-type': 'application/json'} : {})});
    response.end(payload);
    log(status);
  };

  try {
    if ('OPTIONS' === method) return send(204);
    if (!isAuthorized(request)) throw new HttpError(401, 'Unauthorized');

    if ('GET' === method && '/changes' === path) {
      response.writeHead(200, {...CORS_HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-store'});
      changes.stream(response);

      return log(200);
    }

    const {status = 200, body} = await route(method, path, url.searchParams, () => readJson(request));
    send(body === undefined && 200 === status ? 204 : status, body);
    // no player nor meter service to say it
    if (isMock && 'POST' === method && /^\/(spotify|cd)\//.test(path))
      changes.tell(path.startsWith('/cd/') ? 'heard' : 'playback');
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 502;
    send(status, {error: error instanceof Error ? error.message : String(error)});
  }
});

server.listen(Number(PORT), () => console.log(`HK agent listening on :${PORT}${isMock ? ' (mock mode)' : ''}`));
