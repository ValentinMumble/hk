import {createHash} from 'node:crypto';
import {get} from './http.js';
import {normalize, withoutVersionNotes} from './lrclib.js';
import type {Clip, Clips} from './types.js';

/**
 * A song's video clip on YouTube. Its API needs a key and allows 100 searches a day, so this reads the page of results
 * anyone gets, once per clip asked for. YouTube may change that page any day: then no clip is found.
 */
const SEARCH_URL = 'https://www.youtube.com/results';
/** Results that are videos, no channels or playlists. */
const ONLY_VIDEOS = 'EgIQAQ==';
/** In English, past the page that asks about cookies (only the necessary ones), and packed: 0.3 MB instead of 1.2. */
const HEADERS = {'accept-language': 'en', cookie: 'SOCS=CAI', 'accept-encoding': 'gzip'};
/** The songs asked for last, so going back to one asks nothing. */
const KEPT = 50;
/** Results checked for whether they may play outside YouTube. */
const MOST_CHECKED = 3;
const PARTS_URL = 'https://sponsor.ajay.app/api/skipSegments';
const PARTS_MS = 2000;
/** A shorter bit between two parts without music is not worth a stop. */
const SHORTEST_PART_S = 1;
/** After YouTube refused, or changed its page, it is left alone for this long. */
const REST_MS = 10 * 60_000;
/** Under this, a result is most likely not the song's clip. */
const SURE_SCORE = 4;

/** YouTube does not want to answer, or not in a way read here: asking again at once would not help. */
export class Refusal extends Error {}

export type ClipSong = {title: string; artist: string; lengthS?: number};
/** A result: its channel's badge says whether it is the artist's own, or another known one. */
export type Video = {id: string; title: string; channel: string; badge: string; lengthS: number};

type Runs = {runs?: {text?: string}[]};
type VideoRenderer = {
  videoId?: string;
  title?: Runs;
  ownerText?: Runs;
  lengthText?: {simpleText?: string};
  ownerBadges?: {metadataBadgeRenderer?: {style?: string}}[];
};

const textOf = (value?: Runs) => (value?.runs ?? []).map(run => run.text ?? '').join('');
/** "4:21" or "1:02:03" in seconds. */
const secondsOf = (value = '') => value.split(':').reduce((total, part) => total * 60 + Number(part), 0);

/** The videos in the page of results, in its order. */
export const parseResults = (page: string): Video[] => {
  const data = /var ytInitialData = (\{.*?\});<\/script>/s.exec(page)?.[1];

  if (!data) throw new Refusal('YouTube changed its page of results');

  const videos: Video[] = [];
  const walk = (value: unknown) => {
    if (!value || 'object' !== typeof value) return;

    const {videoRenderer: found} = value as {videoRenderer?: VideoRenderer};

    if (found?.videoId) {
      videos.push({
        id: found.videoId,
        title: textOf(found.title),
        channel: textOf(found.ownerText),
        badge: found.ownerBadges?.[0]?.metadataBadgeRenderer?.style ?? '',
        lengthS: secondsOf(found.lengthText?.simpleText),
      });

      return;
    }

    Object.values(value).forEach(walk);
  };
  walk(JSON.parse(data));

  return videos;
};

/** Another recording, someone else's, or a cover standing still over the sound. */
const NOT_A_CLIP =
  /\b(audio|cover|karaoke|instrumental|reaction|reacts?|tutorial|lesson|how to|guitar|drums?|piano|parody|reverse|visuali[sz]er|teaser|trailer|full album|not official)\b|- topic$/i;
const IS_CLIP = /\b(official|music|original)\b.*\bvideo\b|\bvideo ?clip\b|\bclip officiel\b/i;
const IS_LIVE = /\b(live|concert|session|sessions|tour|festival|unplugged|totp|rehearsal)\b/i;
const IS_LYRICS = /\blyrics?\b/i;
const IS_RECORDING = /\b(remaster(ed)?|version|mix|edit)\b/i;

/** How sure it is that this result is the song's clip, 0 when it is not. */
export const clipScore = (video: Video, song: ClipSong): number => {
  const wanted = normalize(withoutVersionNotes(song.title));
  const artist = normalize(song.artist.split(/,|&| feat/i)[0]);
  const title = normalize(video.title);
  const said = `${video.title} ${video.channel}`;
  // what the song's own name says is not a sign of anything
  const isSaid = (sign: RegExp) => sign.test(said) && !sign.test(song.title);

  if (!wanted || !` ${title} `.includes(` ${wanted} `) || !normalize(said).includes(artist)) return 0;
  if (isSaid(NOT_A_CLIP) || !video.lengthS) return 0;

  const isMarked = IS_CLIP.test(video.title);
  // the artist's channel also has the plain recordings, named without the artist, with a still picture
  if (!isMarked && !title.includes(artist)) return 0;

  let score = isMarked ? 3 : 0;
  score += /ARTIST/.test(video.badge) ? 4 : video.badge ? 2 : 0;
  if (song.lengthS) score += near(video.lengthS, song.lengthS, 5) ? 2 : near(video.lengthS, song.lengthS, 45) ? 1 : 0;
  if (isSaid(IS_LIVE)) score -= 4;
  if (isSaid(IS_LYRICS)) score -= 3;
  if (!isMarked && isSaid(IS_RECORDING)) score -= 3;

  return Math.max(0, score);
};

const near = (left: number, right: number, seconds: number) => Math.abs(left - right) <= seconds;

/** The results that can be the song's clip, the surest first. */
export const pickClips = (videos: Video[], song: ClipSong): Video[] =>
  videos
    .map(video => ({video, score: clipScore(video, song)}))
    .filter(({score}) => score >= SURE_SCORE)
    .sort((left, right) => right.score - left.score)
    .map(({video}) => video);

/** Whether YouTube lets it play on another page: the owner can refuse. */
const canPlayHere = async ({id}: Video) => {
  const address = `https://www.youtube.com/watch?v=${id}`;
  const {status} = await get(`https://www.youtube.com/oembed?${new URLSearchParams({format: 'json', url: address})}`);

  return 200 === status;
};

type SkippedPart = {segment: [number, number]; videoDuration: number; votes: number};

/** What is left of a clip without its intro, outro and scenes with no music; undefined when that is all of it. */
export const musicParts = (skipped: SkippedPart[], lengthS: number): Clip['parts'] => {
  // voted down, or told of another cut of the clip
  const trusted = skipped.filter(
    ({votes, videoDuration}) => votes >= 0 && (!videoDuration || near(videoDuration, lengthS, 2)),
  );
  const parts: [number, number][] = [];
  let from = 0;

  for (const [start, end] of trusted.map(({segment}) => segment).sort((left, right) => left[0] - right[0])) {
    if (start - from >= SHORTEST_PART_S) parts.push([from, start]);
    from = Math.max(from, end);
  }

  if (lengthS - from >= SHORTEST_PART_S) parts.push([from, lengthS]);

  return trusted.length && parts.length ? parts : undefined;
};

/** From SponsorBlock, an open list kept by its users. It is told the start of a hash, never which clip. */
const findParts = async ({id, lengthS}: Video): Promise<Clip['parts']> => {
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 4);

  try {
    const {status, body} = await get(`${PARTS_URL}/${hash}?category=music_offtopic&actionType=skip`);
    const told = 200 === status ? (JSON.parse(body) as {videoID: string; segments: SkippedPart[]}[]) : [];

    return musicParts(told.find(({videoID}) => videoID === id)?.segments ?? [], lengthS);
  } catch {
    // the clip plays without it
    return undefined;
  }
};

/** The clip does not wait longer than this for its parts. */
const atMost = <Value>(ms: number, promise: Promise<Value>) =>
  Promise.race([promise, new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), ms))]);

const lookFor = async (song: ClipSong): Promise<Clip | null> => {
  const query = `${song.artist} ${withoutVersionNotes(song.title)} official video`;
  const {status, body} = await get(
    `${SEARCH_URL}?${new URLSearchParams({search_query: query, sp: ONLY_VIDEOS, hl: 'en'})}`,
    HEADERS,
  );

  if (200 !== status) throw new Refusal(`YouTube answered ${status}`);

  for (const video of pickClips(parseResults(body), song).slice(0, MOST_CHECKED)) {
    if (await canPlayHere(video)) {
      const parts = await atMost(PARTS_MS, findParts(video));

      return {id: video.id, title: video.title, channel: video.channel, lengthS: video.lengthS, parts};
    }
  }

  return null;
};

/** Every HK that is open asks for the playing song's clip: the first one starts the search, the others share it. */
export const createClips = (search = lookFor): Clips => {
  const kept = new Map<string, Promise<Clip | null>>();
  let rest: {until: number; reason: Refusal} | null = null;

  return {
    find: song => {
      const key = `${normalize(song.artist)}|${normalize(song.title)}`;
      const known = kept.get(key);

      if (known) return known;
      if (rest && Date.now() < rest.until) return Promise.reject(rest.reason);

      const asked = search(song).catch(error => {
        kept.delete(key);
        if (error instanceof Refusal) rest = {until: Date.now() + REST_MS, reason: error};

        throw error;
      });

      if (kept.size >= KEPT) kept.delete([...kept.keys()][0]);
      kept.set(key, asked);

      return asked;
    },
  };
};
