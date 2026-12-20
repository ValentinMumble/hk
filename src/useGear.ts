import {useCallback, useEffect, useState} from 'react';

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
        const response = await fetch('/api/gear', {
          method: 'POST',
          headers: {...gearHeaders(token), 'content-type': 'application/json'},
          body: JSON.stringify({id, sold}),
        });
        if (!response.ok) {
          const answer = (await response.json().catch(() => ({}))) as {error?: string};
          throw new Error(answer.error ?? `Error ${response.status}`);
        }
      } catch (error) {
        mark(!sold);
        throw error;
      }
    },
    [token],
  );

  return {gear, markSold};
};
