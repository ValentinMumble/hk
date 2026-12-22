import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {ON_DECK, between, flyOff, flyOn, framesOf, poseAt, type Flight, type ReachOf} from './flight';
import {Icon} from './Icon';
import {ENDING_MS} from './usePlayback';

/** A finger that moved the disc less than this only tapped it. */
const TAP_DEGREES = 6;
/** This close to the middle (a share of the radius), a small move would be a wild turn. */
const HUB = 0.15;
/**
 * Between how long and how long the disc takes to stop when a song is skipped, to be reached for, and to be replaced once
 * it is out of the page.
 */
const SKIP_MS = [750, 1000] as const;
const REACH_MS = [100, 300] as const;
const SWAP_MS = [120, 300] as const;
/** The new disc gathers speed. */
const START_MS = 1500;

/**
 * Less motion, or the Pi's screen: its Chromium draws what goes past the top of the screen at the bottom, so the disc
 * fades where it is instead of flying away.
 */
const wantsStill = () =>
  document.documentElement.classList.contains('pi-screen') ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How far the disc goes to be out of the page, with some to spare: it slows down at the end of its way. */
const reachFrom =
  (plate: HTMLElement): ReachOf =>
  direction => {
    const page = plate.closest('main')?.getBoundingClientRect();
    const deck = plate.parentElement?.getBoundingClientRect();

    if (!page || !deck) return 0;

    const radius = deck.width / 2;
    const [toX, toY] = [Math.cos(direction), Math.sin(direction)];
    const aside = toX > 0 ? page.right - deck.right : deck.left - page.left;
    const along = toY > 0 ? page.bottom - deck.bottom : deck.top - page.top;

    return (1.15 * Math.min((aside + 2.5 * radius) / Math.abs(toX), (along + 2.5 * radius) / Math.abs(toY))) / radius;
  };

/** The cover's turning; none when the system asks for less motion. */
const spinOf = (cover: HTMLElement | null) =>
  cover?.getAnimations().find(animation => animation instanceof CSSAnimation && 'turn' === animation.animationName);

/** Brings the disc to a speed (1 is full speed) as a motor does, most of the way first, over `ms`. Returns what stops it. */
const changeSpeed = (cover: HTMLElement | null, to: number, ms: number) => {
  const spin = spinOf(cover);
  const from = spin?.playbackRate ?? to;
  const startedAt = performance.now();
  let frame = 0;
  const step = () => {
    const done = ms ? Math.min(1, (performance.now() - startedAt) / ms) : 1;

    if (spin) spin.playbackRate = to + (from - to) * (1 - done) ** 1.7;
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
 * as a CD would: the disc stops, a hand takes it away, then puts the new one on, which starts to turn.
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
  const shadow = useRef<HTMLSpanElement>(null);
  /** The last way off or on, under way or done. */
  const flown = useRef<{flight: Flight; startedAt: number; animations: Animation[]} | null>(null);
  /** Calls off the start that follows the way on. */
  const callOff = useRef<(() => void) | undefined>(undefined);

  const fly = (flight: Flight) => {
    if (!plate.current || !shadow.current) return;

    const frames = framesOf(flight, plate.current.offsetWidth / 2);
    const timing = {duration: flight.ms, fill: 'forwards'} as const;
    const animations = [plate.current.animate(frames.disc, timing), shadow.current.animate(frames.shadow, timing)];
    flown.current?.animations.forEach(animation => animation.cancel());
    flown.current = {flight, startedAt: performance.now(), animations};
  };

  const poseNow = () =>
    flown.current ? poseAt(flown.current.flight, performance.now() - flown.current.startedAt) : ON_DECK;

  useEffect(() => {
    if (!isStopping) return;

    callOff.current?.();

    const spin = spinOf(cover.current);
    const isTurning = 'running' === spin?.playState && spin.playbackRate > 0;
    const stopMs = isEnding ? ENDING_MS : isTurning ? between(...SKIP_MS) : 0;
    const reachedAt = stopMs + between(...REACH_MS);
    const stopSlowing = changeSpeed(cover.current, 0, stopMs);
    let isLifted = false;
    let isGone = false;
    let away = 0;
    const lifting = window.setTimeout(() => {
      if (!plate.current) return;

      const flight = flyOff(poseNow(), reachFrom(plate.current), wantsStill());
      isLifted = true;
      fly(flight);
      away = window.setTimeout(
        () => {
          isGone = true;
          setAway(true);
        },
        flight.ms + between(...SWAP_MS),
      );
    }, reachedAt);

    return () => {
      stopSlowing();
      window.clearTimeout(lifting);
      window.clearTimeout(away);
      setAway(false);

      let landMs = 0;

      if (isLifted && plate.current) {
        const flight = flyOn(isGone ? null : poseNow(), reachFrom(plate.current), wantsStill());
        landMs = flight.ms;
        fly(flight);
      }

      // It only turns once it is down
      let stopStarting: (() => void) | undefined;
      const landed = window.setTimeout(() => {
        flown.current?.animations.forEach(animation => animation.cancel());
        flown.current = null;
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
      <span ref={shadow} className="plate-shadow" />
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
