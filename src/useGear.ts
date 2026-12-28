import {useCallback, useEffect, useState} from 'react';
import {timeoutSignal} from './timeout';

export type GearItem = {
  id: string;
  group: string;
  kind: string;
  maker: string;
  model: string;
  description: string;
  bought?: string;
  price?: string;
  /** The photo's id, for `/api/gear?photo=`. */
  photo?: string;
  /** Marked as sold here. */
  sold: boolean;
};

export type Gear = {groups: string[]; items: GearItem[]};

/** A piece as the form sends it: without an id it is a new one. */
export type GearDraft = Omit<GearItem, 'id' | 'photo' | 'sold'> & {
  id?: string;
  /** A new photo in base64, null to take it off, or left out to keep the one there. */
  photo?: string | null;
};

/** The last list read, so the sheet opens at once and offline. */
const KEPT_KEY = 'hk.gear';

const keptGear = (): Gear | null => {
  try {
    return JSON.parse(window.localStorage.getItem(KEPT_KEY) ?? 'null');
  } catch {
    return null;
  }
};

const keep = (gear: Gear | null) => {
  try {
    if (gear) window.localStorage.setItem(KEPT_KEY, JSON.stringify(gear));
    else window.localStorage.removeItem(KEPT_KEY);
  } catch {
    // storage can be unavailable in private mode
  }
};

export const gearHeaders = (token: string) => ({authorization: `Bearer ${token}`});

/** Photos go up with the piece: slow on a phone away from home. */
const SAVE_TIMEOUT_MS = 30_000;

/** One change on the server, and its answer; what went wrong in plain words otherwise. */
const change = async (token: string, method: string, query: string, body?: object) => {
  let response: Response;
  try {
    response = await fetch(`/api/gear${query}`, {
      method,
      headers: {...gearHeaders(token), ...(body && {'content-type': 'application/json'})},
      body: body && JSON.stringify(body),
      signal: timeoutSignal(SAVE_TIMEOUT_MS),
    });
  } catch {
    throw new Error('No connection: not saved');
  }
  const answer = (await response.json().catch(() => ({}))) as {error?: string};
  if (!response.ok) throw new Error(answer.error ?? `Not saved: error ${response.status}`);

  return answer;
};

/**
 * The owner's gear, from this app's own server (api/gear.ts), which answers only to the home agent's key: with any
 * other key, or none, there is no gear and no key to open it.
 */
export const useGear = (token: string | null) => {
  const [gear, setGear] = useState<Gear | null>(() => (token ? keptGear() : null));

  useEffect(() => {
    if (!token) return;

    (async () => {
      try {
        const response = await fetch('/api/gear', {headers: gearHeaders(token), cache: 'no-store'});
        if (401 === response.status || 404 === response.status) {
          setGear(null);
          keep(null);

          return;
        }
        if (!response.ok) return;
        const next = (await response.json()) as Gear;
        setGear(next);
        keep(next);
      } catch {
        // Offline: the kept list stays
      }
    })();
  }, [token]);

  /** Shows the piece as sold (or kept) at once, then saves it; a save that fails puts it back. */
  const markSold = useCallback(
    async (id: string, sold: boolean) => {
      if (!token) return;

      const mark = (isSold: boolean) =>
        setGear(current => {
          const next = current && {
            ...current,
            items: current.items.map(item => (item.id === id ? {...item, sold: isSold} : item)),
          };
          keep(next);

          return next;
        });

      mark(sold);
      try {
        await change(token, 'POST', '', {id, sold});
      } catch (error) {
        mark(!sold);
        throw error;
      }
    },
    [token],
  );

  /** Adds a piece, or changes the one with its id. The server's answer is the new list. */
  const savePiece = useCallback(
    async (draft: GearDraft) => {
      if (!token) return;

      const next = (await change(token, 'PUT', '', draft)) as Gear;
      setGear(next);
      keep(next);
    },
    [token],
  );

  const removePiece = useCallback(
    async (id: string) => {
      if (!token) return;

      const next = (await change(token, 'DELETE', `?id=${id}`)) as Gear;
      setGear(next);
      keep(next);
    },
    [token],
  );

  return {gear, markSold, savePiece, removePiece};
};
