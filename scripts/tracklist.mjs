/**
 * The CDs in a Discogs track list, each with its tracks in order. Positions are written "3", "1-3", "1.03", "CD-3" or
 * "CD1-3"; the sides of a record ("A1") and a DVD in the same box are left out. The parts of a track ("4a", "4b") follow
 * each other.
 */
export const discsOf = tracklist => {
  const discs = new Map();
  const add = (track, position) => {
    const found = /^(?:cd[\s-]*)?(?:(\d+)[-.])?(\d+)$/i.exec(position.trim());
    if (!found) return false;

    const disc = Number(found[1] ?? 1);
    discs.set(disc, [...(discs.get(disc) ?? []), {...track, number: Number(found[2])}]);

    return true;
  };

  for (const track of tracklist) {
    if ('heading' === track.type_) continue;
    if (track.position) add(track, track.position.replace(/(\d)[a-z]$/i, '$1'));
    // a suite: its parts are tracks of their own, or parts of one
    else if (track.sub_tracks) {
      const areTracks = track.sub_tracks.map(part => add(part, part.position ?? '')).includes(true);
      if (!areTracks) add(track, (track.sub_tracks[0]?.position ?? '').replace(/\D+$/, ''));
    }
  }

  return [...discs.entries()]
    .sort(([one], [other]) => one - other)
    .map(([, tracks]) => tracks.sort((one, other) => one.number - other.number));
};
