import {describe, expect, it} from 'vitest';
import {parseResults, pickClips, type Video} from './clips.js';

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
