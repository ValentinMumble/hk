import {request} from 'node:http';
import type {Heard, HeardDiscChoice, HeardReply} from './types.js';

/** The meter service of the Pi (screen/meter), which hear.py tells what the CD player plays. */
export const METER = 'http://127.0.0.1:8097';
const TIMEOUT_MS = 4000;

export const CD_KEYS = ['play', 'stop', 'next', 'previous', 'charge', 'recheck'];

const ask = (method: 'GET' | 'POST', path: string): Promise<{status: number; body: string}> =>
  new Promise((resolve, reject) => {
    const asked = request(`${METER}${path}`, {method, timeout: TIMEOUT_MS}, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => (body += chunk));
      response.on('end', () => resolve({status: response.statusCode ?? 0, body}));
    });

    asked.on('timeout', () => asked.destroy(new Error('timed out')));
    asked.on('error', reject);
    asked.end();
  });

export const createHeard = (): Heard => ({
  /** Nothing heard when the Pi has no meter service, or an older one. */
  async read() {
    try {
      const {status, body} = await ask('GET', '/heard');
      const reply = 200 === status ? (JSON.parse(body) as HeardReply | null) : null;

      if (reply && 'number' === typeof reply.nowMs) return reply;
    } catch {
      // no meter service
    }

    return {heard: null, nowMs: Date.now()};
  },

  async discs() {
    const {status, body} = await ask('GET', '/cds').catch(() => ({status: 0, body: ''}));

    if (200 !== status) throw new Error('No CD service on the Pi');

    return (JSON.parse(body) as {discs: HeardDiscChoice[]}).discs;
  },

  async setVolume(volume) {
    const {status} = await ask('POST', `/cd/volume/${volume}`).catch(() => ({status: 0}));

    if (204 !== status) throw new Error('The Pi does not play the CD');
  },

  async press(key) {
    const {status} = await ask('POST', `/cd/${key}`).catch(() => ({status: 0}));

    if (204 !== status)
      throw new Error(503 === status ? 'The CD player is off, or not plugged in' : 'No CD service on the Pi');
  },
});
