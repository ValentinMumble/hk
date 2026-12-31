import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createChanges, type Changes} from './changes';

const encoder = new TextEncoder();

/** An agent whose stream is written by hand; each connection is one more in `streams`. */
const fakeAgent = (status = 200) => {
  const streams: {say: (text: string) => void; cut: () => void}[] = [];
  const open = async (signal: AbortSignal) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({start: given => void (controller = given)});
    streams.push({say: text => controller.enqueue(encoder.encode(text)), cut: () => controller.close()});
    signal.addEventListener('abort', () => {
      try {
        controller.error(new Error('aborted'));
      } catch {
        // over already
      }
    });

    return new Response(200 === status ? body : null, {status});
  };

  return {open, streams};
};

const news = (follows: string[], changed: string[] = []) => `data: ${JSON.stringify({follows, changed})}\n\n`;

const listenTo = (changes: Changes) => {
  const calls: string[] = [];
  changes.onFollows(() => calls.push(changes.follows('playback') ? 'followed' : 'left'));
  changes.onChange('playback', () => calls.push('playback'));

  return calls;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createChanges', () => {
  it('says what is followed, then each change, whatever the pieces they come in', async () => {
    const {open, streams} = fakeAgent();
    const changes = createChanges(open);
    const calls = listenTo(changes);
    changes.start();
    await vi.advanceTimersByTimeAsync(0);

    streams[0].say(news(['playback', 'delay']));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['followed']);

    const message = news(['playback', 'delay'], ['playback']);
    streams[0].say(message.slice(0, 20));
    streams[0].say(message.slice(20) + news(['playback', 'delay'], ['delay']));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['followed', 'playback']);
  });

  it('goes back to asking when the agent does not follow it any more', async () => {
    const {open, streams} = fakeAgent();
    const changes = createChanges(open);
    const calls = listenTo(changes);
    changes.start();
    await vi.advanceTimersByTimeAsync(0);
    streams[0].say(news(['playback']) + news([]) + news([], ['playback']));
    await vi.advanceTimersByTimeAsync(0);

    expect(calls).toEqual(['followed', 'left']);
  });

  it('connects again once cut', async () => {
    const {open, streams} = fakeAgent();
    const changes = createChanges(open);
    const calls = listenTo(changes);
    changes.start();
    await vi.advanceTimersByTimeAsync(0);
    streams[0].say(news(['playback']));
    streams[0].cut();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['followed', 'left']);

    await vi.advanceTimersByTimeAsync(2000);
    streams[1].say(news(['playback']));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['followed', 'left', 'followed']);
  });

  it('takes a silent line for a dead one, not one with signs of life', async () => {
    const {open, streams} = fakeAgent();
    const changes = createChanges(open);
    changes.start();
    await vi.advanceTimersByTimeAsync(0);

    for (let beat = 0; beat < 4; beat += 1) {
      streams[0].say(news(['playback']));
      await vi.advanceTimersByTimeAsync(15_000);
    }
    expect(changes.follows('playback')).toBe(true);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(changes.follows('playback')).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(streams).toHaveLength(2);
  });

  it('leaves an agent without the stream alone for ten minutes', async () => {
    const {open, streams} = fakeAgent(404);
    createChanges(open).start();
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(streams).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(61_000);
    expect(streams).toHaveLength(2);
  });

  it('stops for good', async () => {
    const {open, streams} = fakeAgent();
    const changes = createChanges(open);
    const stop = changes.start();
    await vi.advanceTimersByTimeAsync(0);
    streams[0].say(news(['playback']));
    await vi.advanceTimersByTimeAsync(0);

    stop();
    expect(changes.follows('playback')).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(streams).toHaveLength(1);
  });
});
