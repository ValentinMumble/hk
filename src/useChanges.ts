import {useCallback, useEffect, useMemo, useRef, useSyncExternalStore} from 'react';
import type {Change} from '../agent/src/types';
import type {Api} from './api';
import {createChanges, type Changes} from './changes';

/** The agent's stream, open while the page is seen; null without an agent. */
export const useChanges = (api: Api | null): Changes | null => {
  const changes = useMemo(() => api && createChanges(api.changes), [api]);

  useEffect(() => {
    if (!changes) return;

    let stop: (() => void) | null = null;
    const update = () => {
      if (document.hidden) {
        stop?.();
        stop = null;
      } else {
        stop = stop ?? changes.start();
      }
    };

    update();
    document.addEventListener('visibilitychange', update);

    return () => {
      document.removeEventListener('visibilitychange', update);
      stop?.();
    };
  }, [changes]);

  return changes;
};

/**
 * Whether the agent tells of this, so that it needs no asking. `onChange` is called each time it changes; when the
 * answer itself changes, it is time to read too.
 */
export const useFollowed = (changes: Changes | null, change: Change, onChange: () => void): boolean => {
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => changes?.onChange(change, () => latest.current()), [changes, change]);

  const subscribe = useCallback((listener: () => void) => changes?.onFollows(listener) ?? (() => {}), [changes]);

  return useSyncExternalStore(subscribe, () => changes?.follows(change) ?? false);
};
