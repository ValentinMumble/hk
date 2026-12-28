import {beforeEach, describe, expect, it, vi} from 'vitest';

/** The database, for the test: strings and hashes in memory. */
const {strings, hashes} = vi.hoisted(() => ({
  strings: new Map<string, unknown>(),
  hashes: new Map<string, Record<string, unknown>>(),
}));

vi.mock('@upstash/redis', () => ({
  Redis: class {
    async get(key: string) {
      return structuredClone(strings.get(key) ?? null);
    }
    async set(key: string, value: unknown) {
      strings.set(key, structuredClone(value));
    }
    async del(key: string) {
      strings.delete(key);
    }
    async hgetall(key: string) {
      return hashes.get(key) ?? null;
    }
    async hset(key: string, fields: Record<string, unknown>) {
      hashes.set(key, {...hashes.get(key), ...fields});
    }
    async hdel(key: string, field: string) {
      const {[field]: _gone, ...rest} = hashes.get(key) ?? {};
      hashes.set(key, rest);
    }
  },
}));

import {DELETE, GET, POST, PUT} from '../gear';

type Route = (request: Request) => Promise<Response>;

const ask = async (route: Route, method: string, body?: object, query = '', key = 'the-key') => {
  const response = await route(
    new Request(`https://hk.test/api/gear${query}`, {
      method,
      headers: {authorization: `Bearer ${key}`},
      body: body && JSON.stringify(body),
    }),
  );

  return {status: response.status, answer: (await response.json()) as any};
};

const PIECE = {group: 'Headphones', kind: 'Open', maker: 'Acme', model: 'One Pro', description: 'Fine', bought: '2009'};
const pictureOf = (text: string) => Buffer.from(`RIFF${text}`).toString('base64');
const photoKeys = () => [...strings.keys()].filter(key => key.startsWith('hk:gear:photo:'));

beforeEach(() => {
  strings.clear();
  hashes.clear();
  vi.stubEnv('OWNER_KEY', 'the-key');
  vi.stubEnv('HK_LOCAL', '');
  vi.stubEnv('KV_REST_API_URL', 'https://redis.test');
  vi.stubEnv('KV_REST_API_TOKEN', 'token');
});

describe('/api/gear', () => {
  it('answers only the owner, whatever is asked', async () => {
    strings.set('hk:gear', {groups: ['Headphones'], items: [{...PIECE, id: 'one-pro'}]});
    for (const [route, method, body] of [
      [GET, 'GET'],
      [POST, 'POST', {id: 'one-pro', sold: true}],
      [PUT, 'PUT', PIECE],
      [DELETE, 'DELETE'],
    ] as Array<[Route, string, object?]>) {
      expect((await ask(route, method, body, '?id=one-pro', 'another key')).status).toBe(401);
    }
    expect((await ask(GET, 'GET')).answer.items).toHaveLength(1);
  });

  it('adds a piece with its photo, and numbers an id already taken', async () => {
    const first = await ask(PUT, 'PUT', {...PIECE, photo: pictureOf('one')});
    expect(first.answer.items).toEqual([
      {...PIECE, id: 'one-pro', photo: expect.stringMatching(/^[a-f0-9]{12}$/), sold: false},
    ]);
    const second = await ask(PUT, 'PUT', PIECE);
    expect(second.answer.items.map((item: {id: string}) => item.id)).toEqual(['one-pro-2', 'one-pro']);

    const photo = await GET(
      new Request(`https://hk.test/api/gear?photo=${first.answer.items[0].photo}`, {
        headers: {authorization: 'Bearer the-key'},
      }),
    );
    expect(photo.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await photo.arrayBuffer()).toString()).toBe('RIFFone');
  });

  it('changes one piece only, keeping its photo, its place and its sold mark', async () => {
    await ask(PUT, 'PUT', {...PIECE, photo: pictureOf('one')});
    await ask(PUT, 'PUT', {...PIECE, model: 'Two'});
    await ask(POST, 'POST', {id: 'one-pro', sold: true});
    const {answer} = await ask(PUT, 'PUT', {...PIECE, id: 'one-pro', model: 'One Max', bought: '', price: '€5'});
    expect(answer.items.map((item: {model: string}) => item.model)).toEqual(['Two', 'One Max']);
    expect(answer.items[1]).toMatchObject({id: 'one-pro', price: '€5', sold: true, photo: expect.any(String)});
    expect(answer.items[1]).not.toHaveProperty('bought');
  });

  it('drops a photo nothing shows any more, and only that one', async () => {
    await ask(PUT, 'PUT', {...PIECE, photo: pictureOf('shared')});
    await ask(PUT, 'PUT', {...PIECE, photo: pictureOf('shared')});
    await ask(PUT, 'PUT', {...PIECE, id: 'one-pro', photo: pictureOf('new')});
    expect(photoKeys()).toHaveLength(2);
    await ask(PUT, 'PUT', {...PIECE, id: 'one-pro', photo: null});
    expect(photoKeys()).toHaveLength(1);
    await ask(DELETE, 'DELETE', undefined, '?id=one-pro-2');
    expect(photoKeys()).toHaveLength(0);
  });

  it('removes a piece and its sold mark, so a new one of that name starts unsold', async () => {
    await ask(PUT, 'PUT', PIECE);
    await ask(POST, 'POST', {id: 'one-pro', sold: true});
    expect((await ask(DELETE, 'DELETE', undefined, '?id=one-pro')).answer.items).toEqual([]);
    expect((await ask(PUT, 'PUT', PIECE)).answer.items[0].sold).toBe(false);
  });

  it('keeps a new type while a piece is in it', async () => {
    const groups = async (body: object) => (await ask(PUT, 'PUT', body)).answer.groups;
    expect(await groups({...PIECE, group: 'Microphones'})).toContain('Microphones');
    expect(await groups({...PIECE, id: 'one-pro'})).toEqual(['Hi-fi', 'Speakers', 'Headphones', 'Players']);
  });

  it('refuses what it cannot keep, and changes nothing', async () => {
    await ask(PUT, 'PUT', PIECE);
    const before = structuredClone(strings.get('hk:gear'));
    const refused: Array<[object, number]> = [
      [{...PIECE, model: ' '}, 400],
      [{...PIECE, group: ''}, 400],
      [{...PIECE, description: 'a'.repeat(601)}, 400],
      [{...PIECE, model: 5}, 400],
      [{...PIECE, id: 'not-there'}, 404],
      [{...PIECE, photo: Buffer.from('<svg>').toString('base64')}, 400],
      [{...PIECE, photo: pictureOf('a'.repeat(1_500_001))}, 413],
    ];
    for (const [body, code] of refused) expect((await ask(PUT, 'PUT', body)).status).toBe(code);
    expect((await ask(DELETE, 'DELETE', undefined, '?id=not-there')).status).toBe(404);
    expect(strings.get('hk:gear')).toEqual(before);
    expect(photoKeys()).toHaveLength(0);
  });
});
