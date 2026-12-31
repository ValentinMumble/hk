import type {ServerResponse} from 'node:http';
import type {Change, News} from './types.js';

/** Told together: one tap may send several events. */
const GATHER_MS = 100;
/** Something is said this often: an HK that hears nothing for longer knows the line is dead. */
const BEAT_MS = 15_000;

/**
 * Tells every HK what changed, so that it reads only then. `follows` says what is watched right now: for anything else
 * (Spotify's player away, or signed in to another account) an HK goes on asking by itself.
 */
export const createChanges = () => {
  const listeners = new Set<(news: News) => void>();
  const followed = new Set<Change>();
  const waiting = new Set<Change>();
  let timer: NodeJS.Timeout | undefined;

  const say = () => {
    timer = undefined;
    const news: News = {follows: [...followed], changed: [...waiting]};
    waiting.clear();
    for (const listener of listeners) listener(news);
  };
  const saySoon = () => {
    timer = timer ?? setTimeout(say, GATHER_MS);
  };

  return {
    tell: (change: Change) => {
      waiting.add(change);
      saySoon();
    },

    /** Followed again, it counts as changed: nobody was told meanwhile. */
    follow: (change: Change, isFollowed: boolean) => {
      if (followed.has(change) === isFollowed) return;

      if (isFollowed) {
        followed.add(change);
        waiting.add(change);
      } else {
        followed.delete(change);
      }
      saySoon();
    },

    /** Keeps an answer open, for as long as the HK that asked stays. */
    stream: (response: ServerResponse) => {
      const write = (news: News) => response.write(`data: ${JSON.stringify(news)}\n\n`);
      const beat = setInterval(() => write({follows: [...followed], changed: []}), BEAT_MS);

      listeners.add(write);
      response.on('close', () => {
        listeners.delete(write);
        clearInterval(beat);
      });
      write({follows: [...followed], changed: []});
    },
  };
};

export type Changes = ReturnType<typeof createChanges>;
