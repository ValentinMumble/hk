import {useCallback, useEffect, useState} from 'react';
import type {FoundTrack, SpotifyPlayer} from './api';
import {attempt} from './toast';

/**
 * A song heard from a CD, found on Spotify so that it can be liked there; null while it is not found. `albumUri` is its
 * album there, null when Spotify has the song on others only.
 */
export const useLike = (
  spotify: SpotifyPlayer | null,
  title: string | undefined,
  artist: string | undefined,
  album: string | undefined,
): {isLiked: boolean; toggle: () => void; albumUri: string | null} | null => {
  const [found, setFound] = useState<FoundTrack | null>(null);

  useEffect(() => {
    setFound(null);
    if (!spotify || !title || !artist) return;

    let isCancelled = false;

    (async () => {
      try {
        const track = await spotify.find({title, artist, album});
        if (!isCancelled) setFound(track);
      } catch {
        // not signed in, or an agent too old to look: the song cannot be liked
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [spotify, title, artist, album]);

  const toggle = useCallback(() => {
    if (!spotify || !found) return;

    const saved = !found.saved;
    const show = (isSaved: boolean) =>
      setFound(current => (current?.id === found.id ? {...current, saved: isSaved} : current));

    attempt(
      async () => {
        show(saved);

        try {
          await spotify.like(found.id, saved);
        } catch (error) {
          show(!saved);
          throw error;
        }
      },
      saved ? '💚 Liked' : '💔 Removed from Liked Songs',
    );
  }, [spotify, found]);

  return found && {isLiked: found.saved, toggle, albumUri: found.foundAlbumUri ?? null};
};
