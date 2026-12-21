import {useEffect, useState} from 'react';

/** The Pi's meter service (screen/meter): only the copy on the Pi's own screen can reach it. */
const LEVELS_URL = 'http://127.0.0.1:8097/levels';

/** The left and right levels in dB of the sound the Pi plays, null while it plays nothing. */
export const useLevels = (isOn: boolean): number[] | null => {
  const [levels, setLevels] = useState<number[] | null>(null);

  useEffect(() => {
    if (!isOn) return;

    const source = new EventSource(LEVELS_URL);
    source.onmessage = event => {
      const parts = String(event.data).split(' ').map(Number);
      setLevels(2 === parts.length && parts.every(Number.isFinite) ? parts : null);
    };
    // it tries again by itself
    source.onerror = () => setLevels(null);

    return () => source.close();
  }, [isOn]);

  return levels;
};
