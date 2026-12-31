import {randomBytes} from 'node:crypto';
import {request} from 'node:http';

/** A WebSocket that only listens: the agent has no dependencies, and Node has none of its own before 22. */

const CONNECT_TIMEOUT_MS = 5000;
/** Far more than any message asked for here: past it, this is not the server expected. */
const MAX_BYTES = 1024 * 1024;

const TEXT = 1;
const CLOSE = 8;
const PING = 9;
const PONG = 10;

type Frame = {isLast: boolean; opcode: number; payload: Buffer};

/** The whole frames at the start of `buffer`, and what is left of it. */
export const takeFrames = (buffer: Buffer): {frames: Frame[]; rest: Buffer} => {
  const frames: Frame[] = [];
  let rest = buffer;

  while (rest.length >= 2) {
    const short = rest[1] & 0x7f;
    const start = 126 === short ? 4 : 127 === short ? 10 : 2;

    if (rest.length < start) break;

    const length = 126 === short ? rest.readUInt16BE(2) : 127 === short ? Number(rest.readBigUInt64BE(2)) : short;

    if (rest.length < start + length) break;

    frames.push({
      isLast: 0 !== (rest[0] & 0x80),
      opcode: rest[0] & 0x0f,
      payload: rest.subarray(start, start + length),
    });
    rest = rest.subarray(start + length);
  }

  return {frames, rest};
};

/** An answer to a ping. What a client sends is always masked. */
const pong = (payload: Buffer): Buffer => {
  const mask = randomBytes(4);
  const body = payload.subarray(0, 125);

  return Buffer.concat([
    Buffer.from([0x80 | PONG, 0x80 | body.length]),
    mask,
    body.map((byte, index) => byte ^ mask[index % 4]),
  ]);
};

type Listener = {onOpen: () => void; onMessage: (text: string) => void; onClose: () => void};

/** Listens to a `ws://` address until it closes, which `onClose` says once, also when it never opened. */
export const listenTo = (url: string, {onOpen, onMessage, onClose}: Listener): (() => void) => {
  let isClosed = false;
  let hangUp = () => {};
  const asked = request(url.replace(/^ws:/, 'http:'), {
    timeout: CONNECT_TIMEOUT_MS,
    headers: {
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': randomBytes(16).toString('base64'),
    },
  });
  const close = () => {
    if (isClosed) return;

    isClosed = true;
    asked.destroy();
    hangUp();
    onClose();
  };

  asked.on('error', close);
  asked.on('timeout', close);
  asked.on('response', close);
  asked.on('upgrade', (_response, socket, head) => {
    let waiting = Buffer.alloc(0);
    let message: Buffer[] = [];

    const take = (chunk: Buffer) => {
      const {frames, rest} = takeFrames(Buffer.concat([waiting, chunk]));
      waiting = rest;

      for (const {isLast, opcode, payload} of frames) {
        if (isClosed) return;
        if (CLOSE === opcode) return close();
        if (PING === opcode) socket.write(pong(payload));
        if (opcode > TEXT) continue;

        message.push(payload);

        if (isLast) {
          const text = Buffer.concat(message).toString('utf8');
          message = [];
          onMessage(text);
        }
      }

      if (waiting.length > MAX_BYTES) close();
    };

    hangUp = () => socket.destroy();
    socket.setTimeout(0);
    socket.on('error', close);
    socket.on('close', close);
    socket.on('data', take);
    onOpen();
    take(head);
  });
  asked.end();

  return close;
};
