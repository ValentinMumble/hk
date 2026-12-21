import {useEffect, useRef, useState} from 'react';
import {IS_SCREEN} from './screenMode';
import {useLevels} from './useLevels';

/** The Pi's screen has taller bars, down from the time to the volume. */
const BARS = IS_SCREEN ? 14 : 9;
/** Bars a column comes down at a time: as fast on the tall bars as on the short ones. */
const FALL = Math.round(BARS / 9);
const STEP_MS = 110;
/** Steps between two hits: eighth notes at about 90 beats a minute. */
const EIGHTH = 3;
/** How loud each eighth of a bar hits: the kick on 1 and 3, the snare on 2 and 4, a hi-hat between. */
const HITS = [0.92, 0.42, 0.75, 0.33, 0.83, 0.58, 0.79, 0.42];
/** Eighths the song takes to swell and calm down: four bars. */
const PHRASE = 32;
/** Steps the top light floats where a column pushed it, before it comes down. */
const HOLD = 6;

/**
 * Real levels: all bars light at the loudest peak of the last moments, none this many dB under it. The top follows each
 * song's loudness (falling TOP_FALL_DB a reading when it gets quieter), so a quiet song moves the bars as much as a loud one.
 */
const WINDOW_DB = 20;
const TOP_FALL_DB = 0.04;
/** The top never goes under this, so silence and fade-outs leave the bars dark. */
const QUIETEST_TOP_DB = -20;
/** Real levels come 20 times a second: the top light floats this many of them. */
const LIVE_HOLD = 12;

/** The bars a level in dB lights. */
const barsOf = (decibels: number, top: number) =>
  Math.max(0, Math.min(BARS, Math.round(((decibels - top + WINDOW_DB) / WINDOW_DB) * BARS)));

/** A column: its lit bars, and the top light it pushed up (0 for none), with the steps that one has floated. */
type Level = {lit: number; peak: number; floated: number};

const REST: Level = {lit: 0, peak: 0, floated: 0};

/** The bars a full hit lights, scaled so that a low volume still shows. */
const reachOf = (volume: number) => BARS * Math.sqrt(volume / 100);

/** One step: a hit throws a column up, then it comes down bar by bar; its top light floats, then comes down too. */
const stepOf = ({lit, peak, floated}: Level, hit: number, reach: number): Level => {
  const bed = Math.min(1, Math.round(reach));
  const next = Math.min(Math.round(reach), Math.max(Math.round(hit * reach), lit - FALL, bed));

  return next >= peak
    ? {lit: next, peak: next, floated: 0}
    : {lit: next, peak: floated < HOLD ? peak : peak - 1, floated: floated + 1};
};

/** One real level: a column jumps up to it, and comes down at most FALL bars at a time. */
const liveStepOf = ({lit, peak, floated}: Level, target: number): Level => {
  const next = Math.max(target, lit - FALL);

  return next >= peak
    ? {lit: next, peak: next, floated: 0}
    : {lit: next, peak: floated < LIVE_HOLD ? peak : peak - 1, floated: floated + 1};
};

/** One step with no more sound: FALL bars down, and its top light a bar. */
const fallOf = ({lit, peak}: Level): Level => ({lit: Math.max(0, lit - FALL), peak: Math.max(0, peak - 1), floated: 0});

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
 * The same movement as Tillroll's columns. On the Pi's screen, while the Pi plays, they show the real levels instead.
 */
export const Meter = ({isPlaying, volume}: MeterProps) => {
  const [levels, setLevels] = useState([REST, REST]);
  const live = useLevels(IS_SCREEN);
  const isLive = null !== live;
  const top = useRef(QUIETEST_TOP_DB);

  useEffect(() => {
    if (!live) return;

    top.current = Math.max(...live, top.current - TOP_FALL_DB, QUIETEST_TOP_DB);
    setLevels(previous => previous.map((level, side) => liveStepOf(level, barsOf(live[side], top.current))));
  }, [live]);

  useEffect(() => {
    if (isLive) return;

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
  }, [isPlaying, volume, isLive]);

  return (
    <div className="meter" aria-hidden="true">
      <span>L</span>
      <span>R</span>
      {levels.map(({lit, peak}, side) => (
        <svg key={side} viewBox={`0 0 10 ${BARS * 5 - 2}`} preserveAspectRatio={IS_SCREEN ? 'none' : undefined}>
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
