import {useEffect, useState} from 'react';

const BARS = 9;
const STEP_MS = 110;
/** Steps between two hits: eighth notes at about 90 beats a minute. */
const EIGHTH = 3;
/** How loud each eighth of a bar hits: the kick on 1 and 3, the snare on 2 and 4, a hi-hat between. */
const HITS = [0.92, 0.42, 0.75, 0.33, 0.83, 0.58, 0.79, 0.42];
/** Eighths the song takes to swell and calm down: four bars. */
const PHRASE = 32;
/** Steps the top light floats where a column pushed it, before it comes down. */
const HOLD = 6;

/** A column: its lit bars, and the top light it pushed up (0 for none), with the steps that one has floated. */
type Level = {lit: number; peak: number; floated: number};

const REST: Level = {lit: 0, peak: 0, floated: 0};

/** The bars a full hit lights, scaled so that a low volume still shows. */
const reachOf = (volume: number) => BARS * Math.sqrt(volume / 100);

/** One step: a hit throws a column up, then it comes down bar by bar; its top light floats, then comes down too. */
const stepOf = ({lit, peak, floated}: Level, hit: number, reach: number): Level => {
  const bed = Math.min(1, Math.round(reach));
  const next = Math.min(Math.round(reach), Math.max(Math.round(hit * reach), lit - 1, bed));

  return next >= peak
    ? {lit: next, peak: next, floated: 0}
    : {lit: next, peak: floated < HOLD ? peak : peak - 1, floated: floated + 1};
};

/** One step with no more sound: a bar down, and its top light with it. */
const fallOf = ({lit, peak}: Level): Level => ({lit: Math.max(0, lit - 1), peak: Math.max(0, peak - 1), floated: 0});

/** Up to this much more or less. */
const about = (spread: number) => (Math.random() * 2 - 1) * spread;

/** An eighth's hit, left and right: the same drum, a little apart, and a hi-hat further apart than a kick or a snare. */
const hitsAt = (eighth: number) => {
  const swell = 0.12 * Math.sin((eighth / PHRASE) * 2 * Math.PI);
  const hit = HITS[eighth % HITS.length] + swell + about(0.08);
  const side = about(eighth % 2 ? 0.2 : 0.07);

  return [hit + side, hit - side];
};

type MeterProps = {isPlaying: boolean; volume: number};

/**
 * The L and R bars beside the disc. Spotify does not tell how loud the sound is, so they only play along: they move with
 * a song, higher when the volume is up, each pushing up a light that floats a moment over it, and fall to 0 when it stops or ends.
 * The same movement as Tillroll's columns.
 */
export const Meter = ({isPlaying, volume}: MeterProps) => {
  const [levels, setLevels] = useState([REST, REST]);

  useEffect(() => {
    const reach = reachOf(volume);

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const still = {...REST, lit: isPlaying ? Math.round(reach * 0.7) : 0};
      setLevels([still, still]);

      return;
    }

    if (!isPlaying) {
      let left = BARS;
      const falling = window.setInterval(() => {
        left -= 1;
        setLevels(previous => previous.map(fallOf));
        if (left <= 0) window.clearInterval(falling);
      }, STEP_MS);

      return () => window.clearInterval(falling);
    }

    let current = [REST, REST];
    let steps = 0;
    const timer = window.setInterval(() => {
      if ('visible' !== document.visibilityState) return;

      const hits = 0 === steps % EIGHTH ? hitsAt(steps / EIGHTH) : [0, 0];
      steps += 1;
      current = current.map((level, side) => stepOf(level, hits[side], reach));
      setLevels(current);
    }, STEP_MS);

    return () => window.clearInterval(timer);
  }, [isPlaying, volume]);

  return (
    <div className="meter" aria-hidden="true">
      <span>L</span>
      <span>R</span>
      {levels.map(({lit, peak}, side) => (
        <svg key={side} viewBox={`0 0 10 ${BARS * 5 - 2}`}>
          {Array.from({length: BARS}, (_unused, bar) => (
            <rect
              key={bar}
              y={(BARS - 1 - bar) * 5}
              width="10"
              height="3"
              className={bar < lit || bar === peak - 1 ? undefined : 'unlit'}
            />
          ))}
        </svg>
      ))}
    </div>
  );
};
