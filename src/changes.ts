import type {Change, News} from '../agent/src/types';

/** Nothing for this long, not even the agent's sign of life every 15 seconds: the line is dead. */
const SILENCE_MS = 35_000;
const RETRY_MS = 2000;
const MAX_RETRY_MS = 60_000;
/** An agent from before the stream: it may be updated while the page stays open. */
const TOO_OLD_MS = 10 * 60_000;

const NOTHING: News = {follows: [], changed: []};

/** Still read this often what the agent tells of, should a word of it get lost. */
export const SAFETY_MS = 60_000;

/** The agent's stream: what it watches, and when that changes. */
export type Changes = {
  follows: (change: Change) => boolean;
  /** Calls when something starts or stops being followed: time to read it, and more or less often from then on. */
  onFollows: (listener: () => void) => () => void;
  /** Calls when it changes, while it is followed. Both give back how to stop. */
  onChange: (change: Change, listener: () => void) => () => void;
  /** Listens to the agent, until the function given back is called. */
  start: () => () => void;
};

/** The messages of the stream, each a line of JSON after "data: ". */
async function* readNews(body: ReadableStream<Uint8Array>): AsyncGenerator<News> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';

  for (;;) {
    const {done, value} = await reader.read();

    if (done) return;

    text += decoder.decode(value, {stream: true});
    const messages = text.split('\n\n');
    text = messages.pop() ?? '';
    for (const message of messages) if (message.startsWith('data: ')) yield JSON.parse(message.slice('data: '.length));
  }
}

/** `open` asks for the stream: an EventSource could not send the agent's key. */
export const createChanges = (open: (signal: AbortSignal) => Promise<Response>): Changes => {
  const followsListeners = new Set<() => void>();
  const changeListeners = new Set<{change: Change; listener: () => void}>();
  let followed: Change[] = [];

  const take = ({follows, changed}: News) => {
    const before = followed;
    followed = follows;

    if (before.join() !== follows.join()) for (const listener of followsListeners) listener();

    for (const {change, listener} of changeListeners) {
      if (changed.includes(change) && before.includes(change) && follows.includes(change)) listener();
    }
  };

  /** One connection, for as long as it lasts; how long to wait before the next, null for one that said nothing. */
  const listen = async (isStopped: () => boolean, onAbort: (abort: () => void) => void): Promise<number | null> => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    let silence = window.setTimeout(abort, SILENCE_MS);
    let wait: number | null = null;
    onAbort(abort);

    try {
      const response = await open(controller.signal);

      if (404 === response.status) return TOO_OLD_MS;
      if (!response.ok || !response.body) return null;

      for await (const news of readNews(response.body)) {
        if (isStopped()) break;

        window.clearTimeout(silence);
        silence = window.setTimeout(abort, SILENCE_MS);
        take(news);
        wait = RETRY_MS;
      }
    } catch {
      // out of reach, or cut
    } finally {
      window.clearTimeout(silence);
      controller.abort();
    }

    return wait;
  };

  return {
    follows: change => followed.includes(change),

    onFollows: listener => {
      followsListeners.add(listener);

      return () => followsListeners.delete(listener);
    },

    onChange: (change, listener) => {
      const entry = {change, listener};
      changeListeners.add(entry);

      return () => changeListeners.delete(entry);
    },

    start: () => {
      let isStopped = false;
      let abort = () => {};
      let timer: number | undefined;
      let failedWait = RETRY_MS;

      const connect = async () => {
        const wait = await listen(
          () => isStopped,
          next => (abort = next),
        );

        if (isStopped) return;

        take(NOTHING);
        timer = window.setTimeout(connect, wait ?? failedWait);
        failedWait = null === wait ? Math.min(MAX_RETRY_MS, failedWait * 2) : RETRY_MS;
      };
      connect();

      return () => {
        isStopped = true;
        window.clearTimeout(timer);
        abort();
        take(NOTHING);
      };
    },
  };
};
