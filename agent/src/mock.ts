import {HK_COMMANDS} from './hk.js';
import type {
  Devices,
  HeardNow,
  Hue,
  HueScene,
  HueState,
  Light,
  LyricsLine,
  PlaybackState,
  SpotifyDevice,
  SpotifyPlaylist,
  SpotifyTrack,
} from './types.js';

/** A colourful placeholder so the artwork effects can be seen without Spotify. */
const MOCK_ART =
  'data:image/svg+xml;utf8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 300 300%22%3E%3Cdefs%3E%3ClinearGradient id=%22g%22 x1=%220%22 y1=%220%22 x2=%221%22 y2=%221%22%3E%3Cstop offset=%220%22 stop-color=%22%23ff5e3a%22/%3E%3Cstop offset=%220.5%22 stop-color=%22%23b980ff%22/%3E%3Cstop offset=%221%22 stop-color=%22%2301a7c2%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width=%22300%22 height=%22300%22 fill=%22url(%23g)%22/%3E%3Ccircle cx=%22150%22 cy=%22150%22 r=%2270%22 fill=%22%23ffd166%22/%3E%3C/svg%3E';

/** Made-up words, a line every four seconds through the three-minute mock songs. */
const MOCK_WORDS = [
  'This is a mock song',
  'With mock lyrics that go on',
  'Every line arrives on time',
  'Highlighted as it plays',
  '',
  'La la la, mock mock mock',
  'La la la, around the clock',
  'Nothing here is real at all',
  'But the timing is',
];
const MOCK_LINES: LyricsLine[] = Array.from({length: 42}, (_unused, index) => ({
  timeMs: 6000 + index * 4000,
  text: MOCK_WORDS[index % MOCK_WORDS.length],
}));

const STATUS_REPLY =
  '<?xml version="1.0" encoding="UTF-8"?><harman><avr><common><status><name>heart-alive</name><zone>Main Zone</zone><para>on</para></status></common></avr></harman>';

/** Fake devices so the web app can be developed without the amp or the bridge. */
export const createMockDevices = (): Devices => {
  const lights: Light[] = [
    {id: '1', name: 'Boule', on: false, reachable: true, brightness: 100, hasColor: true, color: '#01a7c2'},
    {id: '2', name: 'Strip', on: true, reachable: true, brightness: 60, hasColor: true, color: '#ff96ca'},
    {id: '3', name: 'Pied', on: false, reachable: true, brightness: 100, hasColor: false, color: '#ffe9c4'},
    {id: '4', name: 'Applique', on: false, reachable: false, brightness: 100, hasColor: false, color: '#ffe9c4'},
    {id: '5', name: 'Porte', on: true, reachable: true, brightness: 86, hasColor: false, color: '#ffd1a0'},
  ];

  const scenes: Array<HueScene & {colors: Record<string, string>}> = [
    {id: 's1', name: 'Concentrer', room: 'Salon', colors: {'1': '#ffffff', '2': '#ffffff'}},
    {id: 's2', name: 'Détente', room: 'Salon', colors: {'1': '#ffaa71', '2': '#ff96ca'}},
    {id: 's3', name: 'Détente', room: 'Chambre', colors: {'2': '#ffaa71'}},
    {id: 's4', name: 'Lecture', room: 'Salon', colors: {'1': '#ffe9c4'}},
    {id: 's5', name: 'Veilleuse', room: 'Chambre', colors: {'2': '#b13333'}},
  ];

  const find = (id: string): Light => {
    const light = lights.find(candidate => candidate.id === id);

    if (!light) throw new Error(`Hue: light ${id} not found`);

    return light;
  };

  const apply = (light: Light, {on, brightness, color, effect, alert}: HueState) => {
    if (undefined !== on) light.on = on;
    if (undefined !== brightness) light.brightness = brightness;
    if (undefined !== color && light.hasColor) light.color = color;
    if (effect || alert) console.log(`[mock] Hue ${light.name} effect=${effect ?? '-'} alert=${alert ?? '-'}`);
  };

  const tracks: SpotifyTrack[] = [
    {
      id: 't1',
      uri: 'spotify:track:t1',
      name: 'Mock Song',
      artists: 'The Mocks',
      album: 'Mockumentary',
      artwork: MOCK_ART,
    },
    {
      id: 't2',
      uri: 'spotify:track:t2',
      name: 'A Very Long Second Take That Keeps Going On (feat. Somebody Famous) - 2011 Remastered Version',
      artists: 'Stub & Fake and the Placeholder Philharmonic Orchestra',
      album: 'Placeholder',
      artwork: null,
    },
  ];
  const spotifyDevices: SpotifyDevice[] = [
    {id: 'd1', name: 'Volumio', isActive: true, volume: 40},
    {id: 'd2', name: 'Laptop', isActive: false, volume: 100},
  ];
  const playlists: SpotifyPlaylist[] = [
    {id: 'liked', uri: 'spotify:user:mock:collection', name: '💚 Liked Songs', image: null},
    {id: 'p1', uri: 'spotify:playlist:p1', name: 'OK', image: null},
    {id: 'p2', uri: 'spotify:playlist:p2', name: 'Discover Weekly', image: null},
  ];
  let connected = true;
  let trackIndex = 0;
  let playback: PlaybackState = {
    isPlaying: !['1', 'unknown'].includes(process.env.HEARD ?? ''),
    progressMs: 30_000,
    readAt: Date.now(),
    shuffle: false,
    repeat: 'off',
    device: {id: 'd1', name: 'Volumio', volume: 40},
    track: {...tracks[0], durationMs: 180_000, saved: false},
    contextUri: null,
  };

  /** Advance the position as time passes, loop at the end. */
  const tick = (): PlaybackState => {
    const now = Date.now();

    if (playback.isPlaying && playback.track) {
      playback.progressMs = (playback.progressMs + now - playback.readAt) % playback.track.durationMs;
    }
    playback.readAt = now;

    return {
      ...playback,
      track: playback.track ? {...playback.track} : null,
      device: playback.device ? {...playback.device} : null,
    };
  };

  const skip = (direction: 1 | -1) => {
    trackIndex = (trackIndex + direction + tracks.length) % tracks.length;
    playback.track = {...tracks[trackIndex], durationMs: 180_000, saved: false};
    playback.progressMs = 0;
    playback.readAt = Date.now();
  };

  let hasBridge = true;
  const hue: Hue = {
    lights: async () => lights.map(light => ({...light})),
    scenes: async () => scenes.map(({id, name, room}) => ({id, name, room})),
    recallScene: async id => {
      const scene = scenes.find(candidate => candidate.id === id);

      if (!scene) throw new Error(`Hue: scene ${id} not found`);

      console.log(`[mock] Hue scene ${scene.name} (${scene.room})`);
      Object.entries(scene.colors).forEach(([lightId, color]) =>
        apply(find(lightId), {on: true, color, brightness: 80}),
      );
    },
    setAll: async state => {
      console.log('[mock] Hue all', state);
      lights.forEach(light => apply(light, state));
    },
    setLight: async (id, state) => {
      console.log(`[mock] Hue light ${id}`, state);
      apply(find(id), state);
    },
    toggle: async id => {
      const light = find(id);
      light.on = !light.on;
      console.log(`[mock] Hue toggle ${id} -> ${light.on}`);

      return light.on;
    },
  };

  // A CD standing where Spotify pauses; HEARD=1 puts one in, playing, HEARD=unknown one Shazam does not know, and
  // HEARD=off a CD player switched off
  let isCharging = process.env.HEARD ? false : null;
  const discs = [
    {title: 'Girl from the North Country', artist: 'Bob Dylan', album: "The Freewheelin' Bob Dylan"},
    {title: 'Masters of War', artist: 'Bob Dylan', album: "The Freewheelin' Bob Dylan"},
  ];
  const choices = [
    {id: '1-0', title: "The Freewheelin' Bob Dylan", artist: 'Bob Dylan', released: '1963-05-27', isLikely: true},
    {id: '2-0', title: 'Unknown Pleasures', artist: 'Joy Division', released: '1979-06-00', isLikely: false},
    {id: '3-0', title: 'All Wet', artist: 'Mr. Oizo', released: '2016', isLikely: false},
  ].map(choice => ({...choice, cover: MOCK_ART, number: null}));
  let discTrack = 0;
  let since = Date.now();
  const discSong = (positionS: number): HeardNow['song'] => ({
    ...discs[discTrack % discs.length],
    disc: {
      title: "The Freewheelin' Bob Dylan",
      artist: 'Bob Dylan',
      released: '1963-05-27',
      tracks: discs,
      at: discTrack % discs.length,
    },
    artwork: MOCK_ART,
    key: String(discTrack % discs.length),
    positionS,
    heardAt: Date.now(),
    since,
    correctedS: 0,
  });
  const isUnknown = 'unknown' === process.env.HEARD;
  let cd: HeardNow | null =
    isUnknown || '1' === process.env.HEARD
      ? {isCd: true, isPlaying: true, song: isUnknown ? null : discSong(20), isUnknown, volume: 45}
      : null;

  return {
    heard: {
      read: async () => ({heard: cd, isCharging, nowMs: Date.now()}),
      discs: async () => choices,
      setVolume: async volume => {
        cd = cd && {...cd, volume};
      },
      press: async key => {
        if ('charge' === key) {
          isCharging = !isCharging;

          return;
        }
        if (!cd) throw new Error('The CD player is not plugged in');

        if (key.startsWith('disc/')) cd = {...cd, song: discSong(20), isUnknown: false};

        const position = cd.song ? cd.song.positionS + (cd.isPlaying ? (Date.now() - cd.song.heardAt) / 1000 : 0) : 0;

        if ('play' === key) cd = {...cd, isPlaying: !cd.isPlaying, song: discSong(position)};
        if ('stop' === key) cd = {...cd, isPlaying: false, song: discSong(0)};
        if (['next', 'previous', 'recheck'].includes(key) || key.startsWith('track/')) {
          if (key.startsWith('track/')) discTrack = Number(key.slice('track/'.length));
          else if ('recheck' !== key) discTrack += 1;
          since = Date.now();
          cd = {...cd, isPlaying: true, song: 'recheck' === key ? null : discSong(0)};
          if ('recheck' === key) setTimeout(() => (cd = cd && {...cd, song: discSong(8)}), 5000);
        }
      },
    },
    clips: {find: async () => ({id: 'dpmAY059TTY', title: 'A clip', channel: 'Its artist', lengthS: 180})},
    lyrics: {
      lookup: async ({artist, title, durationMs}) => ({
        title,
        artist,
        source: 'LRCLIB',
        url: 'https://lrclib.net',
        lyrics: MOCK_WORDS.join('\n'),
        synced: undefined === durationMs ? null : MOCK_LINES,
        instrumental: false,
      }),
    },
    spotify: {
      connected: () => connected,
      account: async () => 'mock',
      authorizeUrl: (redirectUri, state) => `${redirectUri}?code=mock&state=${encodeURIComponent(state)}`,
      authorize: async () => {
        connected = true;
      },
      logout: () => {
        connected = false;
      },
      state: async () => tick(),
      play: async ({uri, contextUri}) => {
        tick();
        if (uri) {
          const found = tracks.find(track => track.uri === uri);
          if (found) {
            trackIndex = tracks.indexOf(found);
            playback.track = {...found, durationMs: 180_000, saved: false};
            playback.progressMs = 0;
          }
        }
        if (contextUri) playback.contextUri = contextUri;
        playback.isPlaying = true;
      },
      pause: async () => {
        tick();
        playback.isPlaying = false;
      },
      next: async () => skip(1),
      previous: async () => skip(-1),
      seek: async positionMs => {
        playback.progressMs = positionMs;
        playback.readAt = Date.now();
      },
      volume: async percent => {
        if (playback.device) playback.device.volume = percent;
      },
      shuffle: async state => {
        playback.shuffle = state;
      },
      repeat: async state => {
        playback.repeat = state;
      },
      transfer: async (deviceId, play) => {
        const device = spotifyDevices.find(candidate => candidate.id === deviceId);
        if (device) playback.device = {id: device.id, name: device.name, volume: device.volume};
        playback.isPlaying = play;
      },
      like: async (_trackId, saved) => {
        if (playback.track) playback.track.saved = saved;
      },
      queue: async () => tracks.filter((_track, index) => index !== trackIndex),
      addToQueue: async uri => {
        console.log(`[mock] Spotify queue ${uri}`);
      },
      radio: async trackId => {
        console.log(`[mock] Spotify radio from ${trackId}`);
        // The real radio takes a few seconds to find and queue its songs
        await new Promise(resolve => setTimeout(resolve, 2000));

        return 20;
      },
      devices: async () => spotifyDevices.map(device => ({...device, isActive: device.id === playback.device?.id})),
      playlists: async () => playlists,
      search: async query =>
        tracks.filter(track => `${track.name} ${track.artists}`.toLowerCase().includes(query.toLowerCase())),
      find: async ({title, artist}) => ({...tracks[0], id: title, name: title, artists: artist, saved: false}),
    },
    hk: {
      send: async (command, para) => {
        console.log(`[mock] HK ${command}${para ? ` "${para}"` : ''}`);

        return HK_COMMANDS[command]?.hasResponse ? STATUS_REPLY : undefined;
      },
    },
    bridge: {
      hue: () => (hasBridge ? hue : null),
      // As long as it takes to walk to the bridge and press its button
      pair: async () => {
        await new Promise(resolve => setTimeout(resolve, 3000));
        hasBridge = true;
      },
      forget: () => {
        hasBridge = false;
      },
    },
  };
};
