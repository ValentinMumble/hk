import type {Clip} from './api';

/** A song this much longer than its clip has it again from its start; a shorter rest is left to the clip's own end. */
const REST_S = 20;
/** Moving to the clip's very end would only end it. */
const LAST_S = 1;

const partsOf = (clip: Clip) => clip.parts ?? [[0, clip.lengthS] as const];

const musicOf = (clip: Clip) => partsOf(clip).reduce((sum, [from, to]) => sum + to - from, 0);

const isRepeated = (clip: Clip, songS: number, lengthS: number | null) => (lengthS ?? songS) - musicOf(clip) > REST_S;

/**
 * Where the clip is when the song is at `songS`: both start together, and the clip's parts without music are passed over.
 * Null once its music is over. `ClipWindow.swift` does the same.
 */
export const clipAt = (clip: Clip, songS: number, lengthS: number | null): number | null => {
  const musicS = musicOf(clip);
  let left = isRepeated(clip, songS, lengthS) ? songS % musicS : songS;

  if (left > musicS - LAST_S) return null;

  for (const [from, to] of partsOf(clip)) {
    if (left < to - from) return from + left;

    left -= to - from;
  }

  return null;
};

/** Where to go when the clip has ended before the song: null when it is nearly over too. */
export const clipAfterEnd = (clip: Clip, songS: number, lengthS: number | null): number | null =>
  isRepeated(clip, songS, lengthS) ? (clipAt(clip, songS, lengthS) ?? partsOf(clip)[0][0]) : null;
