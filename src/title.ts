/** "3:07" from milliseconds. */
export const formatTime = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));

  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** A trailing segment is a version note only when it reads like one; otherwise it is part of the title. */
const VERSION_NOTE =
  /\b(remaster(ed)?|live|edit|version|mix|remix|mono|stereo|demo|acoustic|instrumental|radio|single|bonus|deluxe|anniversary|re-?record(ed|ing)?|feat\.?|featuring|from|session|take|alternate|extended|original|sped up|slowed|cover|karaoke|explicit|clean|\d{4})\b/i;

/**
 * Split "Song (feat. X) - 2011 Remaster" into the title and its version notes, shown smaller. Only trailing
 * groups that look like version notes are taken: "Hot - Blooded", "Song (Part II)" and "(Don't Fear) The Reaper"
 * keep their text.
 */
export const splitTitle = (name: string): {title: string; extras: string[]} => {
  let title = name.trim();
  const extras: string[] = [];

  for (;;) {
    const match = title.match(/^(.+?)\s+(?:\(([^()]*)\)|\[([^\]]*)\])$/) ?? title.match(/^(.+)\s+-\s+(.+)$/);
    const extra = match ? (match[2] ?? match[3]).trim() : '';

    if (!match || !VERSION_NOTE.test(extra)) break;

    extras.unshift(extra);
    title = match[1].trim();
  }

  return {title, extras};
};

/** "1973-03-24" as "24 March 1973", "1979-06-00" as "June 1979", a year alone as it is. */
export const releaseDate = (released: string | null | undefined): string | null => {
  if (!released) return null;

  const [year, month = 0, day = 0] = released.split('-').map(Number);
  if (!month) return String(year);

  return new Date(Date.UTC(year, month - 1, day || 1)).toLocaleDateString('en-GB', {
    day: day ? 'numeric' : undefined,
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
};
