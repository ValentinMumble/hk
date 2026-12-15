import {useEffect, useState} from 'react';

const BARS = 9;
const BEAT_MS = 110;

/** Somewhere between half and full, scaled so that a low volume still shows. */
const randomLevel = (volume: number) => Math.round(BARS * Math.sqrt(volume / 100) * (0.45 + 0.55 * Math.random()));

type MeterProps = {isPlaying: boolean; volume: number};

/**
 * The L and R bars beside the disc. Spotify does not tell how loud the sound is, so they only play along: they move with
 * a song, higher when the volume is up, and fall when it stops.
 */
export const Meter = ({isPlaying, volume}: MeterProps) => {
  const [levels, setLevels] = useState([0, 0]);

  useEffect(() => {
    if (!isPlaying) {
      setLevels([0, 0]);

      return;
    }

    const move = () => setLevels([randomLevel(volume), randomLevel(volume)]);
    move();

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const timer = window.setInterval(() => {
      if ('visible' === document.visibilityState) move();
    }, BEAT_MS);

    return () => window.clearInterval(timer);
  }, [isPlaying, volume]);

  return (
    <div className="meter" aria-hidden="true">
      <span>L</span>
      <span>R</span>
      {levels.map((level, side) => (
        <svg key={side} viewBox={`0 0 10 ${BARS * 5 - 2}`}>
          {Array.from({length: BARS}, (_unused, bar) => (
            <rect
              key={bar}
              y={(BARS - 1 - bar) * 5}
              width="10"
              height="3"
              className={bar < level ? undefined : 'unlit'}
            />
          ))}
        </svg>
      ))}
    </div>
  );
};
