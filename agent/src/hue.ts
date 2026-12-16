import {existsSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import {request as httpRequest, type IncomingMessage} from 'node:http';
import {request as httpsRequest, type RequestOptions} from 'node:https';
import {hexToXy, miredToHex, xyToHex} from './color.js';
import type {Hue, HueBridge, HueScene, HueState, Light} from './types.js';

/** Hue bridge local API (v1). Recent firmware serves it over HTTPS with a self-signed certificate. */
const TIMEOUT_MS = 5000;
/** Philips' finder: the bridges on the network that asks. */
const FINDER_URL = 'https://discovery.meethue.com/';
/** How long to wait for the bridge's button, and the pause between two tries. */
const PAIRING_MS = 30_000;
const PAIRING_PAUSE_MS = 1000;

type RawLight = {
  name: string;
  state: {on: boolean; bri?: number; reachable?: boolean; xy?: [number, number]; ct?: number};
};
type BridgeReply = Array<{success?: unknown; error?: {description?: string}}>;
/** A bridge's address and the key it gave. */
type Login = {url: string; username: string};
/** Scenes as the v1 API lists them. "recycle" ones are temporary, made by apps for their own use. */
export type RawScene = {name: string; type?: string; group?: string; recycle?: boolean};
export type RawGroup = {name: string};

/** The scenes worth showing, with their room's name, sorted by name. Exported for tests. */
export const toScenes = (scenes: Record<string, RawScene>, groups: Record<string, RawGroup>): HueScene[] =>
  Object.entries(scenes)
    .filter(([, scene]) => !scene.recycle)
    .map(([id, scene]) => ({id, name: scene.name, room: (scene.group && groups[scene.group]?.name) || null}))
    .sort((left, right) => left.name.localeCompare(right.name) || (left.room ?? '').localeCompare(right.room ?? ''));

const toLight = ([id, raw]: [string, RawLight]): Light => ({
  id,
  name: raw.name,
  on: raw.state.on,
  reachable: raw.state.reachable ?? true,
  brightness: Math.round(((raw.state.bri ?? 254) / 254) * 100),
  hasColor: undefined !== raw.state.xy,
  color: raw.state.xy ? xyToHex(raw.state.xy) : raw.state.ct ? miredToHex(raw.state.ct) : '#ffe9c4',
});

const toBridgeState = ({on, color, brightness, effect, alert, transition}: HueState) => ({
  ...(undefined === on ? {} : {on}),
  ...(undefined === color ? {} : {xy: hexToXy(color)}),
  ...(undefined === brightness ? {} : {bri: Math.round(1 + (Math.min(100, Math.max(0, brightness)) / 100) * 253)}),
  ...(undefined === effect ? {} : {effect}),
  ...(undefined === alert ? {} : {alert}),
  ...(undefined === transition ? {} : {transitiontime: Math.round(Math.min(6553, Math.max(0, transition)) * 10)}),
});

/** The bridge answers writes with a list of success/error items. Errors only count when nothing succeeded. */
const check = <T>(reply: T): T => {
  if (Array.isArray(reply)) {
    const items = reply as BridgeReply;
    const firstError = items.find(item => item.error)?.error;

    if (firstError && !items.some(item => item.success)) {
      throw new Error(`Hue: ${firstError.description ?? 'unknown error'}`);
    }
  }

  return reply;
};

const callJson = (
  method: 'GET' | 'POST' | 'PUT',
  url: URL,
  body?: unknown,
  {rejectUnauthorized = false}: RequestOptions = {},
) =>
  new Promise<unknown>((resolve, reject) => {
    const payload = undefined === body ? undefined : JSON.stringify(body);
    const options: RequestOptions = {
      method,
      timeout: TIMEOUT_MS,
      rejectUnauthorized,
      headers: payload ? {'content-type': 'application/json', 'content-length': Buffer.byteLength(payload)} : {},
    };
    const onResponse = (response: IncomingMessage) => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', chunk => (raw += chunk));
      response.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error(`Hue: unexpected reply (HTTP ${response.statusCode})`));
        }
      });
    };
    const request =
      'https:' === url.protocol ? httpsRequest(url, options, onResponse) : httpRequest(url, options, onResponse);

    request.on('timeout', () => request.destroy(new Error('timed out')));
    request.on('error', error => reject(new Error(`Hue: ${error.message}`)));
    request.end(payload);
  });

const createHue = ({url: bridgeUrl, username}: Login): Hue => {
  const base = new URL(`/api/${username}/`, bridgeUrl);
  const call = (method: 'GET' | 'PUT', path: string, body?: unknown) => callJson(method, new URL(path, base), body);

  const setLight = async (id: string, state: HueState) => {
    check(await call('PUT', `lights/${id}/state`, toBridgeState(state)));
  };

  return {
    lights: async () => {
      const reply = check(await call('GET', 'lights')) as Record<string, RawLight>;

      return Object.entries(reply).map(toLight);
    },
    scenes: async () => {
      const [scenes, groups] = await Promise.all([call('GET', 'scenes'), call('GET', 'groups')]);

      return toScenes(check(scenes) as Record<string, RawScene>, check(groups) as Record<string, RawGroup>);
    },
    // A room scene is recalled through its room, a scene of loose lights through group 0 (every light)
    recallScene: async id => {
      const scene = check(await call('GET', `scenes/${encodeURIComponent(id)}`)) as RawScene;
      check(await call('PUT', `groups/${scene.group ?? '0'}/action`, {scene: id}));
    },
    setAll: async state => {
      check(await call('PUT', 'groups/0/action', toBridgeState(state)));
    },
    setLight,
    toggle: async id => {
      const raw = check(await call('GET', `lights/${id}`)) as RawLight;
      const on = !raw.state.on;
      await setLight(id, {on});

      return on;
    },
  };
};

const findBridges = async (): Promise<string[]> => {
  const found = (await callJson('GET', new URL(FINDER_URL), undefined, {rejectUnauthorized: true})) as Array<{
    internalipaddress: string;
    port?: number;
  }>;

  return found.map(({internalipaddress, port}) => `https://${internalipaddress}:${port ?? 443}`);
};

/** A key from the bridge, which only gives one in the half minute after its button is pressed. */
const askForKey = async (url: string): Promise<Login | null> => {
  const [item] = (await callJson('POST', new URL('/api', url), {devicetype: 'hk#agent'})) as Array<{
    success?: {username: string};
  }>;

  return item?.success ? {url, username: item.success.username} : null;
};

type BridgeConfig = {
  /** Where the bridge's address and key are kept. */
  file: string;
  /** These three are for tests. */
  find?: () => Promise<string[]>;
  pairingMs?: number;
  pauseMs?: number;
};

export const createHueBridge = ({
  file,
  find = findBridges,
  pairingMs = PAIRING_MS,
  pauseMs = PAIRING_PAUSE_MS,
}: BridgeConfig): HueBridge => {
  let hue: Hue | null = null;

  try {
    if (existsSync(file)) hue = createHue(JSON.parse(readFileSync(file, 'utf8')) as Login);
  } catch (error) {
    console.error(`Hue: cannot read ${file}:`, error);
  }

  return {
    hue: () => hue,
    pair: async () => {
      const urls = await find();

      if (!urls.length) throw new Error('No Hue bridge found on your network');

      const endsAt = Date.now() + pairingMs;
      let hasAnswered = false;
      let problem = '';

      while (Date.now() < endsAt) {
        for (const url of urls) {
          try {
            const login = await askForKey(url);

            if (login) {
              writeFileSync(file, JSON.stringify(login), {mode: 0o600});
              hue = createHue(login);

              return;
            }

            hasAnswered = true;
          } catch (error) {
            // With several bridges, another one may still answer
            problem = error instanceof Error ? error.message : String(error);
          }
        }

        await new Promise(resolve => setTimeout(resolve, pauseMs));
      }

      throw new Error(hasAnswered ? "The bridge's button was not pressed" : problem);
    },
    forget: () => {
      hue = null;
      if (existsSync(file)) unlinkSync(file);
    },
  };
};
