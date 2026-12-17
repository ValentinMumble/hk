import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {Icon} from './Icon';
import {ENDING_MS} from './usePlayback';

/** A finger that moved the disc less than this only tapped it. */
const TAP_DEGREES = 6;
/** This close to the middle (a share of the radius), a small move would be a wild turn. */
const HUB = 0.15;
/**
 * A disc is changed as if by hand, never twice the same way: between how long and how long it takes to stop when a song
 * is skipped, to be reached for, to go up, and to come down.
 */
const SKIP_MS = [600, 800] as const;
const REACH_MS = [80, 300] as const;
const LIFT_MS = [600, 850] as const;
const LAND_MS = [850, 1150] as const;
/** The new disc gathers speed. */
const START_MS = 900;

const between = (min: number, max: number) => min + Math.random() * (max - min);

/** Where a hand holds the disc: off to any side (in % of its size), nearer to you, and turned. */
const poseOf = (far: number, size: number, turn: number) => {
  const side = between(0, 2 * Math.PI);

  return `translate(${Math.cos(side) * far}%, ${Math.sin(side) * far}%) rotate(${turn}deg) scale(${size})`;
};

const inHand = () => poseOf(between(5, 13), between(1.22, 1.38), between(8, 26) * (Math.random() < 0.5 ? -1 : 1));

const wantsStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** From where it is, off the deck and out of sight. Asked for less motion, it only fades. */
const wayUp = (plate: HTMLElement): Keyframe[] => {
  const {transform, opacity} = getComputedStyle(plate);

  return [
    {offset: 0, opacity, easing: 'cubic-bezier(0.5, 0, 0.7, 0.5)', ...(wantsStill() ? {} : {transform})},
    {offset: 0.5, opacity},
    {offset: 1, opacity: 0, ...(wantsStill() ? {} : {transform: inHand()})},
  ];
};

/** From above, or from where it is, to just over the hub, a little off; then on it. */
const wayDown = (plate: HTMLElement, isAway: boolean): Keyframe[] => {
  const {transform, opacity} = getComputedStyle(plate);
  const start = {offset: 0, opacity: isAway ? 0 : opacity, easing: 'cubic-bezier(0.3, 0.5, 0.4, 1)'};

  if (wantsStill()) return [start, {offset: 1, opacity: 1}];

  return [
    {...start, transform: isAway ? inHand() : transform},
    {offset: 0.45, opacity: 1},
    {
      offset: between(0.6, 0.75),
      transform: poseOf(between(1, 2.5), between(1.025, 1.05), between(-5, 5)),
      easing: 'cubic-bezier(0.6, 0, 0.6, 1)',
    },
    {offset: 1, opacity: 1, transform: 'none'},
  ];
};

/** The cover's turning; none when the system asks for less motion. */
const spinOf = (cover: HTMLElement | null) =>
  cover?.getAnimations().find(animation => animation instanceof CSSAnimation && 'turn' === animation.animationName);

/** Brings the disc to a speed (1 is full speed) evenly, over `ms`. Returns what stops the change. */
const changeSpeed = (cover: HTMLElement | null, to: number, ms: number) => {
  const spin = spinOf(cover);
  const from = spin?.playbackRate ?? to;
  const startedAt = performance.now();
  let frame = 0;
  const step = () => {
    const done = ms ? Math.min(1, (performance.now() - startedAt) / ms) : 1;

    if (spin) spin.playbackRate = from + (to - from) * done;
    if (done < 1) frame = requestAnimationFrame(step);
  };
  step();

  return () => cancelAnimationFrame(frame);
};

type DiscProps = {
  artwork: string | null;
  isLoading: boolean;
  isPopping: boolean;
  /** The song is in its last second: the disc slows down to a stop, then turns again with the next song. */
  isEnding: boolean;
  canTurn: boolean;
  onTap: () => void;
  /** Called while a finger turns the disc, with the degrees since the last call, clockwise. */
  onTurn: (degrees: number) => void;
  onRelease: () => void;
};

/**
 * The cover as a CD: it turns while the song plays. A tap goes to the player, and a finger can spin it. The cover changes
 * as a CD would: the disc stops and is lifted off, then the new one comes down from above and turns.
 */
export const Disc = ({artwork, isLoading, isPopping, isEnding, canTurn, onTap, onTurn, onRelease}: DiscProps) => {
  const grip = useRef<{angle: number | null; moved: number} | null>(null);
  /** A turn ends with a click, which must not play or pause. */
  const hasTurned = useRef(false);
  const [isHeld, setHeld] = useState(false);
  const [turned, setTurned] = useState(0);
  const cover = useRef<HTMLImageElement>(null);

  const [shown, setShown] = useState(artwork);
  const [isAway, setAway] = useState(false);
  const isStopping = (isEnding && !isHeld) || artwork !== shown;
  const plate = useRef<HTMLSpanElement>(null);
  /** Calls off the way down and the start that follows. */
  const callOff = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!isStopping) return;

    callOff.current?.();

    const spin = spinOf(cover.current);
    const isTurning = 'running' === spin?.playState && spin.playbackRate > 0;
    const stopMs = isEnding ? ENDING_MS : isTurning ? between(...SKIP_MS) : 0;
    const reachedAt = stopMs + between(...REACH_MS);
    const liftMs = between(...LIFT_MS);
    const stopSlowing = changeSpeed(cover.current, 0, stopMs);
    let lift: Animation | undefined;
    const lifting = window.setTimeout(() => {
      lift = plate.current?.animate(wayUp(plate.current), {duration: liftMs, fill: 'forwards'});
    }, reachedAt);
    const away = window.setTimeout(() => setAway(true), reachedAt + liftMs);

    return () => {
      stopSlowing();
      window.clearTimeout(lifting);
      window.clearTimeout(away);
      setAway(false);

      const landMs = lift ? between(...LAND_MS) : 0;

      if (lift && plate.current) {
        plate.current.animate(wayDown(plate.current, 'finished' === lift.playState), {duration: landMs});
        lift.cancel();
      }

      // It only turns once it is down
      let stopStarting: (() => void) | undefined;
      const landed = window.setTimeout(() => {
        stopStarting = changeSpeed(cover.current, 1, START_MS);
      }, landMs);

      callOff.current = () => {
        window.clearTimeout(landed);
        stopStarting?.();
      };
    };
  }, [isStopping]);

  // The disc gets its new cover while it is away, once loaded; the first one has nothing to wait for
  useEffect(() => {
    if (artwork === shown || (shown && !isAway)) return;

    let isCancelled = false;

    (async () => {
      if (artwork) {
        const image = new Image();
        image.src = artwork;
        // A cover that does not load leaves its place empty
        await image.decode().catch(() => undefined);
      }

      if (!isCancelled) setShown(artwork);
    })();

    return () => {
      isCancelled = true;
    };
  }, [artwork, shown, isAway]);

  /** Where the finger is around the disc, in degrees; null over the hub. */
  const angleOf = (event: PointerEvent) => {
    const {left, top, width, height} = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - left - width / 2;
    const y = event.clientY - top - height / 2;

    return Math.hypot(x, y) < (width / 2) * HUB ? null : (Math.atan2(y, x) * 180) / Math.PI;
  };

  const turn = (event: PointerEvent) => {
    if (!grip.current) return;

    const angle = angleOf(event);
    const previous = grip.current.angle;
    grip.current.angle = angle;

    if (null === angle || null === previous) return;

    // The short way round, past the half turn where the angle jumps from 180 to -180
    const degrees = ((angle - previous + 540) % 360) - 180;
    grip.current.moved += degrees;

    if (!hasTurned.current && Math.abs(grip.current.moved) < TAP_DEGREES) return;

    hasTurned.current = true;
    setHeld(true);
    setTurned(current => current + degrees);
    onTurn(degrees);
  };

  const release = () => {
    if (!grip.current) return;

    grip.current = null;

    if (hasTurned.current) onRelease();

    setHeld(false);
  };

  return (
    <button
      type="button"
      className={`disc ${isHeld ? 'held' : ''}`}
      aria-label="Play or pause (double tap to like, turn to seek)"
      data-no-swipe
      onPointerDown={event => {
        hasTurned.current = false;

        if (!canTurn) return;

        event.currentTarget.setPointerCapture(event.pointerId);
        grip.current = {angle: angleOf(event), moved: 0};
      }}
      onPointerMove={turn}
      onPointerUp={release}
      onPointerCancel={release}
      onClick={() => {
        if (!hasTurned.current) onTap();
      }}
    >
      <span ref={plate} className="plate">
        {shown ? (
          <img ref={cover} src={shown} alt="" draggable={false} style={{rotate: `${turned}deg`}} />
        ) : (
          <span className={`disc-empty ${isLoading ? 'skeleton' : ''}`} />
        )}
      </span>
      {isPopping && (
        <span className="pop" aria-hidden="true">
          <Icon name="heart" filled />
        </span>
      )}
    </button>
  );
};
