import {describe, expect, it} from 'vitest';
import {clipAfterEnd, clipAt} from './clipPosition';

const clip = {id: 'a', title: 'A clip', channel: 'Its artist', lengthS: 244};
/** A story before the song, and one in its middle. */
const story = {...clip, lengthS: 200, parts: [[30, 90] as const, [120, 180] as const]};

describe('clipAt', () => {
  it('starts with the song, whatever their lengths', () => {
    expect(clipAt(clip, 82, 259)).toBe(82);
    expect(clipAt(clip, 82, 200)).toBe(82);
    expect(clipAt(clip, 82, null)).toBe(82);
  });

  it('passes over the parts without music', () => {
    expect(clipAt(story, 0, 120)).toBe(30);
    expect(clipAt(story, 59, 120)).toBe(89);
    expect(clipAt(story, 60, 120)).toBe(120);
    expect(clipAt(story, 100, 120)).toBe(160);
  });

  it('leaves the clip to its end for the last seconds of a song a bit longer', () => {
    expect(clipAt(clip, 250, 259)).toBeNull();
    expect(clipAfterEnd(clip, 250, 259)).toBeNull();
  });

  it('starts again under a song much longer', () => {
    expect(clipAt(clip, 254, 429)).toBe(10);
    expect(clipAt(story, 130, 300)).toBe(40);
    expect(clipAt(clip, 274, null)).toBe(30);
    expect(clipAfterEnd(clip, 243.5, 429)).toBe(0);
    expect(clipAfterEnd(clip, 245, 429)).toBe(1);
  });
});
