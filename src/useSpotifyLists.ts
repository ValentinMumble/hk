import {useCallback, useEffect, useState} from 'react';
import type {SpotifyDevice, SpotifyPlayer, SpotifyPlaylist, SpotifyTrack} from './api';

/**
 * The lists around the player: Connect devices, playlists (Liked Songs first, as the agent sends them) and up next.
 * Each is read once connected and again when its menu opens; up next also for each new song. A failed read keeps the
 * list it had.
 */
export const useSpotifyLists = (spotify: SpotifyPlayer, connected: boolean, playingId: string | null) => {
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [queue, setQueue] = useState<SpotifyTrack[]>([]);

  const loadDevices = useCallback(async () => {
    try {
      setDevices(await spotify.devices());
    } catch {
      // keep the list
    }
  }, [spotify]);

  const loadPlaylists = useCallback(async () => {
    try {
      setPlaylists(await spotify.playlists());
    } catch {
      // keep the list
    }
  }, [spotify]);

  const loadQueue = useCallback(async () => {
    try {
      setQueue(await spotify.queue());
    } catch {
      // keep the list
    }
  }, [spotify]);

  useEffect(() => {
    if (!connected) return;

    loadDevices();
    loadPlaylists();
  }, [connected, loadDevices, loadPlaylists]);

  useEffect(() => {
    if (connected && playingId) loadQueue();
  }, [connected, playingId, loadQueue]);

  return {devices, playlists, queue, loadDevices, loadPlaylists, loadQueue};
};
