import {createHash} from 'node:crypto';
import {Redis} from '@upstash/redis';
import {env, handle, HttpError, json, readJson} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {countTraffic} from './_lib/traffic.js';

/** The owner's gear: one small JSON list, only here (never in this public repo), changed from the page's form. */
const KEY = 'hk:gear';
/** What was sold: a hash of piece ids, apart from the list. */
const SOLD = 'hk:gear:sold';
/** Each photo as base64, one key each so the list stays small; its id is a hash of the picture, so it never changes. */
const photoKey = (id: string) => `hk:gear:photo:${id}`;
/** The form sends them at 600px: well under this. */
const MAX_PHOTO_BYTES = 1_500_000;

type Item = {
  id: string;
  group: string;
  kind: string;
  maker: string;
  model: string;
  description: string;
  bought?: string;
  price?: string;
  photo?: string;
};
type Gear = {groups: string[]; items: Item[]};

/** What a first visit starts from. */
const EMPTY: Gear = {groups: ['Hi-fi', 'Speakers', 'Headphones', 'Players'], items: []};

const connect = () => {
  const url = env('KV_REST_API_URL');
  const token = env('KV_REST_API_TOKEN');
  countTraffic('hk', url, token);

  return new Redis({url, token, responseEncoding: false});
};

function owner(request: Request) {
  if (!isOwner(request)) throw new HttpError(401, 'This page is private');
}

/** The type of a picture, from its first bytes, or null when it is not one a browser made. */
const pictureType = (bytes: Buffer) => {
  if ('RIFF' === bytes.subarray(0, 4).toString('latin1')) return 'image/webp';
  if ('\x89PNG' === bytes.subarray(0, 4).toString('latin1')) return 'image/png';

  return 0xff === bytes[0] && 0xd8 === bytes[1] ? 'image/jpeg' : null;
};

const withSold = (gear: Gear, sold: Record<string, unknown> | null) => ({
  ...gear,
  items: gear.items.map(item => ({...item, sold: Boolean(sold?.[item.id])})),
});

const answer = async (redis: Redis, gear: Gear) => json(withSold(gear, await redis.hgetall(SOLD)));

/** Saves the list, without the groups added for a piece that left them, then drops a photo no piece shows any more. */
const save = async (redis: Redis, {groups, items}: Gear, oldPhoto?: string) => {
  const isUsed = (group: string) => EMPTY.groups.includes(group) || items.some(item => item.group === group);
  const gear = {groups: groups.filter(isUsed), items};
  await redis.set(KEY, {...gear, updatedAt: new Date().toISOString()});
  if (oldPhoto && !items.some(item => item.photo === oldPhoto)) await redis.del(photoKey(oldPhoto));

  return gear;
};

/** An id from the model's name ("One Pro" gives one-pro), numbered when another piece has it. */
const newId = (model: string, items: Item[]) => {
  const named =
    model
      .normalize('NFD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 36)
      .replace(/^-+|-+$/g, '') || 'piece';
  let id = named;
  for (let count = 2; items.some(item => item.id === id); count++) id = `${named}-${count}`;

  return id;
};

/** The list with what was sold, or with `?photo=<id>` that photo. Only for the owner's key: anyone else gets 401. */
export function GET(request: Request) {
  return handle(async () => {
    owner(request);
    const redis = connect();
    const photo = new URL(request.url).searchParams.get('photo');
    if (photo) {
      if (!/^[a-f0-9]{12}$/.test(photo)) throw new HttpError(400, 'Which photo?');
      const picture = await redis.get<string>(photoKey(photo));
      if (!picture) throw new HttpError(404, 'No such photo');
      const bytes = Buffer.from(picture, 'base64');

      return new Response(bytes, {
        headers: {
          'content-type': pictureType(bytes) ?? 'application/octet-stream',
          'cache-control': 'private, max-age=31536000, immutable',
        },
      });
    }

    return answer(redis, (await redis.get<Gear>(KEY)) ?? EMPTY);
  });
}

/** `{id, sold}`: marks a piece as sold, or as kept again. */
export function POST(request: Request) {
  return handle(async () => {
    owner(request);
    const {id, sold} = await readJson(request);
    if ('string' !== typeof id || !/^[a-z0-9-]{1,40}$/.test(id) || 'boolean' !== typeof sold) {
      throw new HttpError(400, 'Expected {id, sold}');
    }
    const redis = connect();
    if (sold) await redis.hset(SOLD, {[id]: '1'});
    else await redis.hdel(SOLD, id);

    return json({id, sold});
  });
}

/**
 * Adds a piece, or with an `id` changes that one: `{id?, group, kind, maker, model, description, bought, price, photo?}`.
 * The photo is a new one in base64, null to take it off, or left out to keep it. Answers the whole list.
 */
export function PUT(request: Request) {
  return handle(async () => {
    owner(request);
    const given = await readJson(request);
    const text = (name: string, most: number) => {
      const value = given[name] ?? '';
      if ('string' !== typeof value || value.length > most) throw new HttpError(400, `The ${name} is too long`);

      return value.trim();
    };
    const fields = {
      group: text('group', 30),
      kind: text('kind', 60),
      maker: text('maker', 60),
      model: text('model', 80),
      description: text('description', 600),
      bought: text('bought', 160),
      price: text('price', 60),
    };
    if (!fields.model || !fields.group) throw new HttpError(400, 'A piece needs a model and a group');

    const bytes = 'string' === typeof given.photo ? Buffer.from(given.photo, 'base64') : null;
    if (bytes && bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'This photo is too big');
    if (bytes && !pictureType(bytes)) throw new HttpError(400, 'This photo is not a WebP, PNG or JPEG');

    const redis = connect();
    const gear = (await redis.get<Gear>(KEY)) ?? EMPTY;
    const before = gear.items.find(item => item.id === given.id);
    if (undefined !== given.id && !before) throw new HttpError(404, 'This piece is gone: reload the page');

    let photo = null === given.photo ? undefined : before?.photo;
    if (bytes) {
      photo = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
      await redis.set(photoKey(photo), bytes.toString('base64'));
    }
    const {bought, price, ...rest} = fields;
    const item: Item = {
      id: before?.id ?? newId(fields.model, gear.items),
      ...rest,
      ...(bought && {bought}),
      ...(price && {price}),
      ...(photo && {photo}),
    };
    const items = before ? gear.items.map(other => (other === before ? item : other)) : [item, ...gear.items];
    const groups = gear.groups.includes(item.group) ? gear.groups : [...gear.groups, item.group];

    return answer(redis, await save(redis, {groups, items}, before?.photo));
  });
}

/** `?id=`: removes a piece for good, with its photo and its sold mark. Answers the whole list. */
export function DELETE(request: Request) {
  return handle(async () => {
    owner(request);
    const id = new URL(request.url).searchParams.get('id');
    const redis = connect();
    const gear = (await redis.get<Gear>(KEY)) ?? EMPTY;
    const gone = gear.items.find(item => item.id === id);
    if (!gone) throw new HttpError(404, 'This piece is gone: reload the page');
    const kept = await save(redis, {...gear, items: gear.items.filter(item => item !== gone)}, gone.photo);
    await redis.hdel(SOLD, gone.id);

    return answer(redis, kept);
  });
}
