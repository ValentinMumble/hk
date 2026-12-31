import {createServer, get, type IncomingMessage, type Server} from 'node:http';
import type {AddressInfo, Socket} from 'node:net';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createChanges} from './changes.js';
import {followMeter, followPlayer} from './follow.js';
import {takeFrames} from './socket.js';
import type {News} from './types.js';

const servers: Server[] = [];

const listen = (server: Server): Promise<string> =>
  new Promise(resolve => {
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });

/** The timers are fake, the sockets are not: they get their turn here. */
const until = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 20_000 && !condition(); attempt++)
    await new Promise(resolve => setImmediate(resolve));

  expect(condition()).toBe(true);
};

beforeEach(() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']});
});

afterEach(() => {
  vi.useRealTimers();
  for (const server of servers.splice(0)) server.close();
});

/** A text message as a server sends it, not masked. */
const frame = (text: string, opcode = 1, isLast = true): Buffer => {
  const payload = Buffer.from(text);
  const head = Buffer.alloc(payload.length > 125 ? 4 : 2);
  head[0] = (isLast ? 0x80 : 0) | opcode;
  head[1] = payload.length > 125 ? 126 : payload.length;
  if (payload.length > 125) head.writeUInt16BE(payload.length, 2);

  return Buffer.concat([head, payload]);
};

describe('takeFrames', () => {
  it('waits for the rest of a message', () => {
    const long = 'é'.repeat(300);
    const both = Buffer.concat([frame('short'), frame(long)]);
    const cut = both.length - 5;
    const first = takeFrames(both.subarray(0, cut));

    expect(first.frames.map(({payload}) => payload.toString())).toEqual(['short']);

    const second = takeFrames(Buffer.concat([first.rest, both.subarray(cut)]));

    expect(second.frames.map(({payload}) => payload.toString())).toEqual([long]);
    expect(second.rest).toHaveLength(0);
  });
});

describe('the stream each HK listens to', () => {
  const open = async () => {
    const changes = createChanges();
    changes.follow('delay', true);
    vi.advanceTimersByTime(1000);
    const news: News[] = [];
    let isLeft = false;
    const url = await listen(
      createServer((_request, response) => {
        response.on('close', () => (isLeft = true));
        changes.stream(response);
      }),
    );
    const response = await new Promise<IncomingMessage>(resolve => get(url, resolve));
    response.on('error', () => undefined);
    response.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) if (line) news.push(JSON.parse(line.replace('data: ', '')));
    });
    await until(() => 1 === news.length);

    return {changes, news, leave: () => response.destroy(), isLeft: () => isLeft};
  };

  it('says at once what is watched, then what changes, together', async () => {
    const {changes, news} = await open();
    expect(news).toEqual([{follows: ['delay'], changed: []}]);

    changes.tell('delay');
    changes.tell('delay');
    changes.follow('playback', true);
    vi.advanceTimersByTime(100);
    await until(() => 2 === news.length);

    expect(news[1]).toEqual({follows: ['delay', 'playback'], changed: ['delay', 'playback']});
  });

  it('says when something is not watched any more', async () => {
    const {changes, news} = await open();
    changes.follow('delay', false);
    vi.advanceTimersByTime(100);
    await until(() => 2 === news.length);

    expect(news[1]).toEqual({follows: [], changed: []});
  });

  it('gives a sign of life, until the HK leaves', async () => {
    const {news, leave, isLeft} = await open();
    vi.advanceTimersByTime(15_000);
    await until(() => 2 === news.length);
    expect(news[1]).toEqual({follows: ['delay'], changed: []});

    leave();
    await until(isLeft);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('followPlayer', () => {
  const start = async (username: string) => {
    const player = {username, sockets: [] as Socket[], asked: 0};
    const server = createServer((_request, response) => {
      player.asked += 1;
      response.end(JSON.stringify({username: player.username}));
    });
    server.on('upgrade', (_request, socket: Socket) => {
      socket.on('error', () => undefined);
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      player.sockets.push(socket);
    });
    const seen = {changes: 0, followed: [] as boolean[]};
    followPlayer(
      async () => 'Owner',
      {onChange: () => (seen.changes += 1), onFollowed: isFollowed => seen.followed.push(isFollowed)},
      await listen(server),
    );
    await until(() => 1 === seen.followed.length);

    return {player, seen};
  };

  it("tells of the owner's events, whatever their pieces", async () => {
    const {player, seen} = await start('owner');
    expect(seen.followed).toEqual([true]);

    player.sockets[0].write(Buffer.concat([frame('{"type":', 1, false), frame('"cluster"}', 0)]));
    await until(() => 1 === seen.changes);
  });

  it("tells twice of the player's own changes, which Spotify learns of later", async () => {
    const {player, seen} = await start('owner');
    player.sockets[0].write(Buffer.concat([frame('{"type":"playing"}'), frame('{"type":"volume"}')]));
    await until(() => 2 === seen.changes);

    vi.advanceTimersByTime(2000);
    expect(seen.changes).toBe(3);
  });

  it('tells once of what comes from Spotify', async () => {
    const {player, seen} = await start('owner');
    player.sockets[0].write(frame('{"type":"cluster"}'));
    await until(() => 1 === seen.changes);

    vi.advanceTimersByTime(2000);
    expect(seen.changes).toBe(1);
  });

  it('answers a ping, masked as a client must', async () => {
    const {player} = await start('owner');
    const answers: Buffer[] = [];
    player.sockets[0].on('data', chunk => answers.push(chunk));
    player.sockets[0].write(frame('hi', 9));
    await until(() => answers.length > 0);

    const [head, length, ...rest] = answers[0];
    expect([head, length]).toEqual([0x8a, 0x82]);
    expect(String.fromCharCode(rest[4] ^ rest[0], rest[5] ^ rest[1])).toBe('hi');
  });

  it("leaves someone else's alone, until the owner is back", async () => {
    const {player, seen} = await start('guest');
    expect(seen.followed).toEqual([false]);

    player.username = 'owner';
    player.sockets[0].write(frame('{}'));
    await until(() => 2 === seen.followed.length);

    expect(seen).toEqual({changes: 0, followed: [false, true]});
  });

  it('is not followed once closed, and connects again', async () => {
    const {player, seen} = await start('owner');
    player.sockets[0].destroy();
    await until(() => 2 === seen.followed.length);
    expect(seen.followed).toEqual([true, false]);

    vi.advanceTimersByTime(5000);
    await until(() => 3 === seen.followed.length);
    expect(seen.followed).toEqual([true, false, true]);
  });
});

describe('followMeter', () => {
  const start = async (status: number) => {
    const seen = {changes: 0, followed: [] as boolean[]};
    let say = (_text: string) => {};
    const url = await listen(
      createServer((_request, response) => {
        response.writeHead(status);
        say = text => response.write(text);
        if (200 === status) response.write(': still here\n\n');
        else response.end();
      }),
    );
    followMeter(url, {
      onChange: () => (seen.changes += 1),
      onFollowed: isFollowed => seen.followed.push(isFollowed),
    });
    await until(() => seen.followed.length > 0);

    return {seen, say: (text: string) => say(text)};
  };

  it('tells of a change, not of a sign of life', async () => {
    const {seen, say} = await start(200);
    expect(seen).toEqual({changes: 0, followed: [true]});

    say('data: changed\n\n');
    await until(() => 1 === seen.changes);
  });

  it('is not followed by an older meter service', async () => {
    const {seen} = await start(404);
    expect(seen).toEqual({changes: 0, followed: [false]});
  });
});
