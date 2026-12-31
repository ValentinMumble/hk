export type HueState = {
  on?: boolean;
  color?: string;
  brightness?: number;
  /** Cycle through hues (colour lights only). */
  effect?: 'colorloop' | 'none';
  /** One blink, or breathe for 15 s. */
  alert?: 'select' | 'lselect' | 'none';
  /** Fade duration in seconds. */
  transition?: number;
};

export type Light = {
  id: string;
  name: string;
  on: boolean;
  reachable: boolean;
  /** 0-100 */
  brightness: number;
  hasColor: boolean;
  /** Current colour at full brightness, or the white it produces, for display. */
  color: string;
};

/** A scene saved on the bridge (in the Hue app), with the room it belongs to. */
export type HueScene = {id: string; name: string; room: string | null};

export type Hue = {
  lights(): Promise<Light[]>;
  scenes(): Promise<HueScene[]>;
  recallScene(id: string): Promise<void>;
  /** Apply a state to every light at once (Hue group 0). */
  setAll(state: HueState): Promise<void>;
  setLight(id: string, state: HueState): Promise<void>;
  /** Flip one light and return its new on/off state. */
  toggle(id: string): Promise<boolean>;
};

/** The bridge added from the app's settings, if there is one. */
export type HueBridge = {
  /** Null until a bridge is added. */
  hue(): Hue | null;
  /** Find the bridge on the network and wait for its button to be pressed. */
  pair(): Promise<void>;
  forget(): void;
};

export type Hk = {
  /** Send a command; resolves with the device reply for the few commands that answer. */
  send(command: string, para?: string): Promise<string | undefined>;
};

export type PlaybackState = {
  isPlaying: boolean;
  /** Position in the track when the state was read, with the time it was read. */
  progressMs: number;
  readAt: number;
  shuffle: boolean;
  repeat: 'off' | 'track' | 'context';
  device: {id: string; name: string; volume: number} | null;
  track: {
    id: string;
    uri: string;
    name: string;
    artists: string;
    album: string;
    artwork: string | null;
    durationMs: number;
    /** In the user's Liked Songs. */
    saved: boolean;
  } | null;
  contextUri: string | null;
};

export type SpotifyDevice = {id: string; name: string; isActive: boolean; volume: number};
export type SpotifyPlaylist = {id: string; uri: string; name: string; image: string | null};
export type SpotifyTrack = {
  id: string;
  uri: string;
  name: string;
  artists: string;
  album: string;
  albumUri?: string;
  artwork: string | null;
};

export type Spotify = {
  connected(): boolean;
  /** The id of the account it is signed in to. */
  account(): Promise<string>;
  authorizeUrl(redirectUri: string, state: string): string;
  authorize(code: string, redirectUri: string): Promise<void>;
  logout(): void;
  state(): Promise<PlaybackState>;
  play(body: {uri?: string; contextUri?: string}): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  volume(percent: number): Promise<void>;
  shuffle(state: boolean): Promise<void>;
  repeat(state: PlaybackState['repeat']): Promise<void>;
  transfer(deviceId: string, play: boolean): Promise<void>;
  /** Add to or remove from Liked Songs. */
  like(trackId: string, saved: boolean): Promise<void>;
  /** Upcoming tracks, as Spotify reports them. */
  queue(): Promise<SpotifyTrack[]>;
  addToQueue(uri: string): Promise<void>;
  /** Queue songs like the track after the current one. Resolves with how many were queued. */
  radio(trackId: string): Promise<number>;
  devices(): Promise<SpotifyDevice[]>;
  playlists(): Promise<SpotifyPlaylist[]>;
  search(query: string): Promise<SpotifyTrack[]>;
  /** A song heard from a CD: the one in Liked Songs if any, else the best match; null when Spotify lacks it. */
  find(song: SongNames): Promise<FoundTrack | null>;
};

export type SongNames = {title: string; artist: string; album?: string};

/**
 * A song looked for by its names, and whether it is in Liked Songs. `foundAlbumUri` is the album asked for, null when
 * the song was not found on it.
 */
export type FoundTrack = SpotifyTrack & {saved: boolean; foundAlbumUri?: string | null};

/** A song's video clip on YouTube. */
export type Clip = {
  id: string;
  title: string;
  channel: string;
  lengthS: number;
  /** Where its music is, from and to in seconds; absent when it is all music, as far as is known. */
  parts?: (readonly [number, number])[];
};

export type Clips = {
  /** Null when the song has none, or none that may play outside YouTube. */
  find: (song: {title: string; artist: string; lengthS?: number}) => Promise<Clip | null>;
};

/** One line of time-coded lyrics: when it starts in the song, and its words (empty for a pause). */
export type LyricsLine = {timeMs: number; text: string};

export type LyricsResult = {
  title: string;
  artist: string;
  /** Where the words come from, for the credit link. */
  source: 'LRCLIB' | 'Genius';
  url: string;
  lyrics: string;
  /** Time-coded lines, only when the source has them for a recording of this length. */
  synced: LyricsLine[] | null;
  instrumental: boolean;
};

/** The song to find lyrics for. Without its length, time-coded lyrics cannot be trusted and are not used. */
export type Song = {artist: string; title: string; durationMs?: number};

export type Lyrics = {
  lookup(song: Song): Promise<LyricsResult>;
};

/** A song the Pi heard, as Shazam knows it. */
export type HeardSong = {
  title: string;
  artist: string;
  album: string | null;
  artwork: string | null;
  key: string;
  /** Where the song stood at heardAt, in seconds. */
  positionS: number;
  /** When, in ms since 1970 on the Pi's clock. */
  heardAt: number;
  /** When this song began to show: tells two plays of the same song apart. */
  since?: number;
  /** How far Shazam has moved the song since, in seconds: lyrics put in step by hand do not follow it. */
  correctedS?: number;
  /** The disc it is on, when it is one of the owner's CDs (screen/hear/cds.py). */
  disc?: HeardDisc | null;
};

export type HeardDisc = {
  title: string;
  artist: string;
  /** When the album first came out: "1973-03-24", "1979-06-00" or "1970". */
  released?: string | null;
  /** With each one's length as printed on the sleeve, when it is. */
  tracks: {title: string; artist: string; lengthS?: number | null}[];
  /** The song's place in the tracks, from 0. */
  at: number;
};

/** One of the owner's discs, to pick the one that plays when Shazam does not know its songs. */
export type HeardDiscChoice = {
  id: string;
  title: string;
  artist: string;
  released: string | null;
  cover: string | null;
  /** Which disc of its album, from 1; null when it is the only one. */
  number: number | null;
  /** Its first songs are as long as the ones just heard. */
  isLikely: boolean;
};

/** How far the time-coded lyrics of a song were moved by hand, in seconds: the same on every HK. */
export type LyricsDelay = {id: string | null; delayS: number};

/** What an HK is told of: what Spotify plays, what the Pi hears, how far the lyrics were moved by hand. */
export type Change = 'playback' | 'heard' | 'delay';

/** One message of the agent's stream: what it watches at the moment, and what has just changed of it. */
export type News = {follows: Change[]; changed: Change[]};

/** What the Pi hears: the CD player plugged into it, or a microphone. */
export type HeardNow = {
  /** The CD player, whose keys can be pressed from here. */
  isCd: boolean;
  isPlaying: boolean;
  /** Play was pressed and the disc is not heard yet. */
  isStarting?: boolean;
  /** Null until Shazam names it. */
  song: HeardSong | null;
  /** Shazam does not know this one. */
  isUnknown: boolean;
  /** Volumio's volume, 0 to 100, when the Pi plays the CD's sound (the hk_cd plugin). */
  volume?: number | null;
};

/** With the Pi's own time, as the reader's clock may be off. */
export type HeardReply = {
  heard: HeardNow | null;
  /** Whether the CD player charges on the Pi's USB; null when the Pi cannot switch that power, or for no player. */
  isCharging?: boolean | null;
  nowMs: number;
};

export type Heard = {
  read(): Promise<HeardReply>;
  /**
   * play (which also pauses), stop, next, previous, recheck (names the song again), track/4 (the disc's fifth track),
   * disc/123-0 (the disc that plays, by its id in discs), or charge (which also stops charging).
   */
  press(key: string): Promise<void>;
  /** The owner's CDs, the likely ones first. */
  discs(): Promise<HeardDiscChoice[]>;
  setVolume(volume: number): Promise<void>;
};

export type Devices = {
  hk: Hk;
  bridge: HueBridge;
  spotify: Spotify | null;
  lyrics: Lyrics;
  clips: Clips;
  heard: Heard;
};
