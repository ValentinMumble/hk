// Sends the owner's gear list and photos to the shared Redis, where api/gear.ts serves them to the owner only. The list
// lives outside this public repo: GEAR_DIR (default ~/dev/papyrus/hk/gear) holds gear.json and a photos/ folder.
// Photos are kept under a hash of their bytes, so a photo already sent is not sent again. Run with `npm run upload-gear`.
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {Redis} from '@upstash/redis';

const folder = process.env.GEAR_DIR ?? join(homedir(), 'dev/papyrus/hk/gear');
const redis = new Redis({
  url: process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
  responseEncoding: false,
});
const gear = JSON.parse(readFileSync(join(folder, 'gear.json'), 'utf8'));

const used = new Set();
for (const item of gear.items) {
  const file = item.photo && join(folder, 'photos', item.photo);
  if (!file || !existsSync(file)) {
    if (item.photo) console.log(`No photo file for ${item.id}: ${item.photo}`);
    delete item.photo;
    continue;
  }
  const bytes = readFileSync(file);
  const photo = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  used.add(photo);
  item.photo = photo;
  if (!(await redis.exists(`hk:gear:photo:${photo}`))) {
    await redis.set(`hk:gear:photo:${photo}`, bytes.toString('base64'));
    console.log(`Sent the photo of ${item.id} (${Math.round(bytes.length / 1024)} KB)`);
  }
}
await redis.set('hk:gear', {...gear, updatedAt: new Date().toISOString()});

let cursor = '0';
do {
  const [next, keys] = await redis.scan(cursor, {match: 'hk:gear:photo:*', count: 200});
  cursor = String(next);
  const unused = keys.filter(key => !used.has(key.slice('hk:gear:photo:'.length)));
  if (unused.length) await redis.del(...unused);
} while ('0' !== cursor);

console.log(`Sent ${gear.items.length} pieces, ${used.size} photos`);
