import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {deviceName} from '../agent/src/spotify-replies';
import {createSpotifyClient} from './spotifyClient';
import {challengeFor, loadLogin, type SpotifyLogin} from './spotifyLogin';

type Call = {method: string; url: URL; body: string; token: string | null};

const LOGIN_KEY = 'hk.spotify.login';
const track = {
  id: 'song',
  uri: 'spotify:track:song',
  name: 'Around the World - 2011 Remaster',
  duration_ms: 200_000,
  artists: [{name: 'Daft Punk'}, {name: 'Somebody'}],
};

let store: Map<string, string>;
let calls: Call[];

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {status, headers});

/** Answers each request by its "METHOD /path"; anything else fails the test. */
const answer = (replies: Record<string, (call: Call) => Response>) => {
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const url = new URL(address);
    const headers = new Headers(init.headers);
    const call = {
      method: init.method ?? 'GET',
      url,
      body: String(init.body ?? ''),
      token: headers.get('authorization'),
    };
    calls.push(call);
    const reply = replies[`${call.method} ${url.pathname.replace('/v1', '')}`];

    if (!reply) throw new Error(`Not expected: ${call.method} ${address}`);

    return reply(call);
  });
};

const signIn = (login: Partial<SpotifyLogin> = {}) =>
  store.set(
    LOGIN_KEY,
    JSON.stringify({
      clientId: 'app',
      accessToken: 'old',
      refreshToken: 'r1',
      expiresAt: Date.now() + 3_600_000,
      ...login,
    }),
  );

beforeEach(() => {
  store = new Map();
  calls = [];
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('challengeFor', () => {
  it("matches the PKCE standard's example", async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('a song heard from a CD', () => {
  const found = (id: string, name: string, artist: string) => ({...track, id, name, artists: [{name: artist}]});

  it('is the one in Liked Songs, among the versions of that song only', async () => {
    signIn();
    answer({
      'GET /search': () =>
        json({
          tracks: {
            items: [
              found('other', 'Ok Then', 'Somebody Else'),
              found('single', 'Ok Then', 'Mr. Oizo'),
              found('album', 'Ok Then - 2016 Version', 'Mr. Oizo'),
            ],
          },
        }),
      'GET /me/tracks/contains': ({url}) =>
        json(
          url.searchParams
            .get('ids')
            ?.split(',')
            .map(id => 'album' === id),
        ),
    });

    const song = await createSpotifyClient(() => {}).find({title: 'Ok Then', artist: 'Mr. Oizo'});

    expect(song).toMatchObject({id: 'album', saved: true});
    expect(calls[1].url.searchParams.get('ids')).toBe('single,album');
  });

  it('comes with the album asked for, whichever version is liked', async () => {
    signIn();
    const on = (id: string, album: string) => ({
      ...found(id, 'Ok Then', 'Mr. Oizo'),
      album: {name: album, uri: `spotify:album:${id}`},
    });
    answer({
      'GET /search': () =>
        json({
          tracks: {
            items: [on('hits', 'Electro Hits'), on('deluxe', 'The Church (Deluxe)'), on('church', 'The Church')],
          },
        }),
      'GET /me/tracks/contains': () => json([true, false, false]),
    });
    const client = createSpotifyClient(() => {});
    const song = {title: 'Ok Then', artist: 'Mr. Oizo'};

    expect(await client.find({...song, album: 'The Church'})).toMatchObject({
      id: 'hits',
      foundAlbumUri: 'spotify:album:church',
    });
    expect((await client.find({...song, album: 'All Wet'}))?.foundAlbumUri).toBeNull();
    expect((await client.find(song))?.foundAlbumUri).toBeNull();
  });

  it('is nothing when Spotify only has other songs', async () => {
    signIn();
    answer({'GET /search': () => json({tracks: {items: [found('other', 'Okay', 'Mr. Oizo')]}})});

    expect(await createSpotifyClient(() => {}).find({title: 'Ok Then', artist: 'Mr. Oizo'})).toBeNull();
  });
});

describe('deviceName', () => {
  it('names the work Mac, and only it', () => {
    expect(deviceName('Some-Name-AB12CD34EF')).toBe('MacMumble Pro');
    expect(deviceName('Volumio')).toBe('Volumio');
    expect(deviceName('Living-Room-SOUNDTOUCH')).toBe('Living-Room-SOUNDTOUCH');
  });
});

describe('createSpotifyClient', () => {
  it('reads an empty answer as nothing playing', async () => {
    signIn();
    answer({'GET /me/player': () => new Response(null, {status: 204})});

    expect((await createSpotifyClient(() => {}).state()).track).toBeNull();
  });

  it('renews a login that is over once for several requests, and keeps the new one', async () => {
    signIn({expiresAt: Date.now() - 1});
    answer({
      'POST /api/token': () => json({access_token: 'new', refresh_token: 'r2', expires_in: 3600}),
      'GET /me/player/devices': () => json({devices: []}),
    });
    const client = createSpotifyClient(() => {});

    await Promise.all([client.devices(), client.devices(), client.devices()]);

    expect(calls.filter(call => '/api/token' === call.url.pathname)).toHaveLength(1);
    expect(calls.filter(call => 'Bearer new' === call.token)).toHaveLength(3);
    expect(loadLogin()).toMatchObject({accessToken: 'new', refreshToken: 'r2'});
  });

  it('forgets a login that Spotify ended, and says so', async () => {
    signIn({expiresAt: Date.now() - 1});
    answer({'POST /api/token': () => json({error: 'invalid_grant'}, 400)});
    const onExpired = vi.fn();

    await expect(createSpotifyClient(onExpired).devices()).rejects.toThrow('sign in again');
    expect(onExpired).toHaveBeenCalledOnce();
    expect(loadLogin()).toBeNull();
  });

  it('keeps the login when the renewal only could not reach Spotify', async () => {
    signIn({expiresAt: Date.now() - 1});
    answer({});

    await expect(createSpotifyClient(() => {}).devices()).rejects.toThrow('unreachable');
    expect(loadLogin()).not.toBeNull();
  });

  it('wakes the device used last when none is active, then sends the command again', async () => {
    signIn();
    store.set('hk.spotify.device', 'amp');
    let isAwake = false;
    answer({
      'PUT /me/player/play': () =>
        isAwake ? new Response(null, {status: 204}) : json({error: {message: 'No', reason: 'NO_ACTIVE_DEVICE'}}, 404),
      'GET /me/player/devices': () =>
        json({
          devices: [
            {id: 'phone', name: 'Phone', is_active: false},
            {id: 'amp', name: 'Amp', is_active: false},
          ],
        }),
      'PUT /me/player': call => {
        expect(JSON.parse(call.body)).toEqual({device_ids: ['amp'], play: false});
        isAwake = true;

        return new Response(null, {status: 204});
      },
    });

    await createSpotifyClient(() => {}).play();
    expect(calls).toHaveLength(4);
  });

  it('stays quiet after too many requests', async () => {
    signIn();
    answer({'GET /me/player/devices': () => json({}, 429, {'retry-after': '60'})});
    const client = createSpotifyClient(() => {});

    await expect(client.devices()).rejects.toThrow('too many requests');
    await expect(client.devices()).rejects.toThrow('too many requests');
    expect(calls).toHaveLength(1);
  });

  it('finds the words of the playing song on LRCLIB', async () => {
    signIn();
    answer({
      'GET /me/player': () => json({is_playing: true, item: track}),
      'GET /me/tracks/contains': () => json([true]),
      'GET /api/search': call => {
        expect(call.url.searchParams.get('artist_name')).toBe('Daft Punk');
        expect(call.url.searchParams.get('track_name')).toBe('Around the World');
        expect(call.token).toBeNull();

        return json([
          {
            id: 1,
            trackName: 'Around the World',
            artistName: 'Daft Punk',
            duration: 200,
            instrumental: false,
            plainLyrics: 'la',
            syncedLyrics: '[00:01.00] la',
          },
        ]);
      },
    });

    expect(await createSpotifyClient(() => {}).lyrics()).toMatchObject({
      trackId: 'song',
      synced: [{timeMs: 1000, text: 'la'}],
    });
  });
});
