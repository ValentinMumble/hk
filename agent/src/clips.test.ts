import {afterEach, describe, expect, it, vi} from 'vitest';
import {createClips, musicParts, parseResults, pickClips, Refusal, type Video} from './clips.js';

const ARTIST = 'BADGE_STYLE_TYPE_VERIFIED_ARTIST';
const KNOWN = 'BADGE_STYLE_TYPE_VERIFIED';

const video = (title: string, channel: string, badge: string, lengthS: number): Video => ({
  id: `${channel}: ${title}`,
  title,
  channel,
  badge,
  lengthS,
});

const first = (videos: Video[], song: {title: string; artist: string; lengthS?: number}) =>
  pickClips(videos, song)[0]?.title;

describe('pickClips', () => {
  it("takes the artist's own clip, even when it is longer than the song", () => {
    const videos = [
      video('Mr Oizo - All Wet (Official Video)', 'Ed Banger Records', KNOWN, 261),
      video('All Wet (feat. Siriusmo)', 'Mr Oizo - Topic', '', 192),
      video('Mr Oizo - Hand In The Fire (feat. Charli XCX) [Official Video]', 'Ed Banger Records', KNOWN, 184),
    ];

    expect(first(videos, {title: 'All Wet', artist: 'Mr. Oizo', lengthS: 192})).toBe(videos[0].title);
  });

  it('prefers it to a copy by somebody else', () => {
    const videos = [
      video("Guns N' Roses - Estranged (Music Video) (Remastered) [HQ/HD/4K]", 'Somebody', '', 582),
      video("Guns N' Roses - Estranged", "Guns N' Roses", ARTIST, 588),
    ];

    expect(first(videos, {title: 'Estranged', artist: "Guns N' Roses", lengthS: 563})).toBe(videos[1].title);
  });

  it('finds it for a remaster, and leaves out recordings with a still picture', () => {
    const videos = [
      video('Pink Floyd - Money (2023 Remaster)', 'Pink Floyd', ARTIST, 383),
      video('Pink Floyd - Money (Official Music Video)', 'Pink Floyd', ARTIST, 284),
    ];

    expect(first(videos, {title: 'Money - 2011 Remastered Version', artist: 'Pink Floyd', lengthS: 382})).toBe(
      videos[1].title,
    );
    expect(pickClips(videos, {title: 'Money', artist: 'Pink Floyd', lengthS: 382})).toHaveLength(1);
  });

  it('finds nothing among sounds, covers, live takes and other songs', () => {
    const videos = [
      video('Mr. Oizo - Ok Then (Official Audio)', 'Ed Banger Records', KNOWN, 123),
      video('Ok Then', 'Mr Oizo - Topic', '', 123),
      video('Mr.Oizo - Ok Then', 'Somebody', '', 123),
      video('Mr Oizo - Ok Then (drum cover) Official Video', 'Somebody', '', 123),
      video('Mr. Oizo - Ok Then (Live at a festival)', 'Mr. Oizo', ARTIST, 123),
      video('Mr Oizo - Flat beat (Official Video)', 'fcommunications', '', 187),
    ];

    expect(pickClips(videos, {title: 'Ok Then', artist: 'Mr. Oizo', lengthS: 122})).toEqual([]);
  });

  it('does not mind a word that is in the name of the song', () => {
    const videos = [video('Wings - Live and Let Die (Official Video)', 'Paul McCartney', ARTIST, 193)];

    expect(first(videos, {title: 'Live and Let Die', artist: 'Wings', lengthS: 193})).toBe(videos[0].title);
  });
});

describe('parseResults', () => {
  it('reads the videos in the page', () => {
    const renderer = {
      videoId: 'abc',
      title: {runs: [{text: 'A '}, {text: 'song'}]},
      ownerText: {runs: [{text: 'Its artist'}]},
      lengthText: {simpleText: '1:02:03'},
      ownerBadges: [{metadataBadgeRenderer: {style: ARTIST}}],
    };
    const data = JSON.stringify({contents: [{list: [{videoRenderer: renderer}, {channelRenderer: {}}]}]});

    expect(parseResults(`<script>var ytInitialData = ${data};</script>`)).toEqual([
      {id: 'abc', title: 'A song', channel: 'Its artist', badge: ARTIST, lengthS: 3723},
    ]);
  });

  it('says when the page has changed', () => {
    expect(() => parseResults('<html></html>')).toThrow('YouTube changed');
  });
});

describe('createClips', () => {
  afterEach(() => vi.useRealTimers());

  const song = {title: 'Money', artist: 'Pink Floyd'};
  const clip = {id: 'abc', title: 'Money', channel: 'Pink Floyd', lengthS: 284};

  it('searches once a song, however many ask at once, and later', async () => {
    const search = vi.fn(async () => clip);
    const clips = createClips(search);

    expect(await Promise.all([clips.find(song), clips.find({...song, title: 'MONEY'})])).toEqual([clip, clip]);
    expect(await clips.find(song)).toEqual(clip);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('remembers that a song has none', async () => {
    const search = vi.fn(async () => null);
    const clips = createClips(search);

    expect(await clips.find(song)).toBeNull();
    expect(await clips.find(song)).toBeNull();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('asks again after a lost connection, but leaves YouTube alone after a refusal', async () => {
    vi.useFakeTimers();
    const search = vi
      .fn(async () => clip as typeof clip | null)
      .mockRejectedValueOnce(new Error('timed out'))
      .mockRejectedValueOnce(new Refusal('YouTube answered 429'));
    const clips = createClips(search);

    await expect(clips.find(song)).rejects.toThrow('timed out');
    await expect(clips.find(song)).rejects.toThrow('429');
    await expect(clips.find({...song, title: 'Time'})).rejects.toThrow('429');
    expect(search).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect(await clips.find(song)).toEqual(clip);
  });
});

describe('musicParts', () => {
  const skip = (from: number, to: number, votes = 0, videoDuration = 0) => ({
    segment: [from, to] as [number, number],
    votes,
    videoDuration,
  });

  it('leaves out the intro, the outro and the scenes, in any order', () => {
    expect(musicParts([skip(222.3, 252.2, 3, 252.2), skip(0, 4, 9, 252.2)], 253)).toEqual([[4, 222.3]]);
    expect(musicParts([skip(100, 120), skip(110, 130)], 200)).toEqual([
      [0, 100],
      [130, 200],
    ]);
  });

  it('is the whole clip when nothing is known, or not to be trusted', () => {
    expect(musicParts([], 200)).toBeUndefined();
    expect(musicParts([skip(0, 30, -1), skip(0, 20, 5, 320)], 200)).toBeUndefined();
    expect(musicParts([skip(0, 200)], 200)).toBeUndefined();
  });
});
