// The track lists of the owner's CDs, from their Discogs collection, for the Pi to tell the next song of the one that
// plays (screen/hear/cds.py). Kept outside this public repo: CDS_FILE (default ~/dev/papyrus/hk/cds.json), then copied to
// the Pi (CDS_HOST, default "volumio"). A CD already in the file is not asked again. Needs DISCOGS_TOKEN. Run with
// `npm run cds` after adding CDs to the collection.
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {discsOf} from './tracklist.mjs';

const file = process.env.CDS_FILE ?? join(homedir(), 'dev/papyrus/hk/cds.json');
const host = process.env.CDS_HOST ?? 'volumio';
/** Discogs takes 60 requests a minute. */
const PAUSE_MS = 1100;

const discogs = async route => {
  await wait(PAUSE_MS);
  const response = await fetch(`https://api.discogs.com/${route}`, {
    headers: {
      authorization: `Discogs token=${process.env.DISCOGS_TOKEN}`,
      'user-agent': 'hk/1.0 +https://hk.vumble.dev',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Discogs answered ${response.status} for ${route.split('?')[0]}`);

  return response.json();
};

/** "Cluster (4)": Discogs numbers the artists that share a name, and stars the ones written another way. */
const nameOf = artists => artists.map(({name}) => name.replace(/ \(\d+\)$/, '').replace(/\*$/, '')).join(' & ');

const known = new Map((existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []).map(cd => [cd.id, cd]));
const {username} = await discogs('oauth/identity');
const owned = [];
for (let page = 1, pages = 1; page <= pages; page += 1) {
  const listed = await discogs(
    `users/${encodeURIComponent(username)}/collection/folders/0/releases?per_page=100&page=${page}`,
  );
  pages = listed.pagination.pages;
  owned.push(...listed.releases);
}

const ids = new Set(
  owned.filter(({basic_information: record}) => record.formats?.some(({name}) => /cd/i.test(name))).map(({id}) => id),
);
const cds = [];
for (const id of ids) {
  if (!known.has(id)) {
    const release = await discogs(`releases/${id}`);
    const artist = nameOf(release.artists);
    known.set(id, {
      id,
      artist,
      title: release.title,
      discs: discsOf(release.tracklist).map(tracks =>
        tracks.map(track => ({title: track.title, artist: track.artists ? nameOf(track.artists) : artist})),
      ),
    });
    console.log(`${cds.length + 1} of ${ids.size}: ${artist}, ${release.title}`);
  }
  cds.push(known.get(id));
}
writeFileSync(file, `${JSON.stringify(cds, null, 1)}\n`);
execFileSync('scp', ['-q', file, `${host}:hk-screen/cds.json`]);
console.log(`${cds.length} CDs, on the Pi`);
