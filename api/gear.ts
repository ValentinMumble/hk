import {Redis} from '@upstash/redis';
import {env, handle, HttpError, json, readJson} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {countTraffic} from './_lib/traffic.js';

/** The owner's gear: one small JSON list, written by scripts/upload-gear.mjs, kept out of this public repo. */
const KEY = 'hk:gear';
/** What was sold, set from the page: a hash of piece ids. Apart from the list, so an upload keeps it. */
const SOLD = 'hk:gear:sold';
/** Each photo as base64 (WebP with transparency, or JPEG), one key each so the list stays small; its id is a hash of the
 * picture, so it never changes. */
const photoKey = (id: string) => `hk:gear:photo:${id}`;

type Gear = {items: Array<{id: string}>};

const connect = () => {
  const url = env('KV_REST_API_URL');
  const token = env('KV_REST_API_TOKEN');
  countTraffic('hk', url, token);

  return new Redis({url, token, responseEncoding: false});
};

function owner(request: Request) {
  if (!isOwner(request)) throw new HttpError(401, 'This page is private');
}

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
      const type = 'RIFF' === bytes.subarray(0, 4).toString('latin1') ? 'image/webp' : 'image/jpeg';

      return new Response(bytes, {
        headers: {'content-type': type, 'cache-control': 'private, max-age=31536000, immutable'},
      });
    }
    const [gear, sold] = await Promise.all([redis.get<Gear>(KEY), redis.hgetall<Record<string, string>>(SOLD)]);
    if (!gear) throw new HttpError(404, 'No gear uploaded yet');

    return json({...gear, items: gear.items.map(item => ({...item, sold: Boolean(sold?.[item.id])}))});
  });
}

/** `{id, sold}`: marks a piece as sold, or as kept again. */
export function POST(request: Request) {
  return handle(async () => {
    owner(request);
    const {id, sold} = await readJson(request);
    if ('string' !== typeof id || 'boolean' !== typeof sold) throw new HttpError(400, 'Expected {id, sold}');
    const redis = connect();
    const gear = await redis.get<Gear>(KEY);
    if (!gear?.items.some(item => item.id === id)) throw new HttpError(404, 'No such piece');
    if (sold) await redis.hset(SOLD, {[id]: '1'});
    else await redis.hdel(SOLD, id);

    return json({id, sold});
  });
}
