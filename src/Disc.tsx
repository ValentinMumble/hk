import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {Icon} from './Icon';
import {ENDING_MS} from './usePlayback';

/** A finger that moved the disc less than this only tapped it. */
const TAP_DEGREES = 6;
/** This close to the middle (a share of the radius), a small move would be a wild turn. */
const HUB = 0.15;

type DiscProps = {
  artwork: string | null;
  isLoading: boolean;
  isPopping: boolean;
  /** The song is in its last second: the disc slows down to a stop, and turns again with the next song. */
  isEnding: boolean;
  canTurn: boolean;
  onTap: () => void;
  /** Called while a finger turns the disc, with the degrees since the last call, clockwise. */
  onTurn: (degrees: number) => void;
  onRelease: () => void;
};

/** The cover as a CD: it turns while the song plays. A tap goes to the player, and a finger can spin it. */
export const Disc = ({artwork, isLoading, isPopping, isEnding, canTurn, onTap, onTurn, onRelease}: DiscProps) => {
  const grip = useRef<{angle: number | null; moved: number} | null>(null);
  /** A turn ends with a click, which must not play or pause. */
  const hasTurned = useRef(false);
  const [isHeld, setHeld] = useState(false);
  const [turned, setTurned] = useState(0);
  const cover = useRef<HTMLImageElement>(null);

  useEffect(() => {
    // None when the system asks for less motion
    const spin = cover.current
      ?.getAnimations()
      .find(animation => animation instanceof CSSAnimation && 'turn' === animation.animationName);

    if (!isEnding || !spin) return;

    const startedAt = performance.now();
    let frame = 0;
    const slowDown = () => {
      spin.playbackRate = Math.max(0, 1 - (performance.now() - startedAt) / ENDING_MS);

      if (spin.playbackRate > 0) frame = requestAnimationFrame(slowDown);
    };
    slowDown();

    return () => {
      cancelAnimationFrame(frame);
      spin.playbackRate = 1;
    };
  }, [isEnding]);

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
      {artwork ? (
        <img ref={cover} key={artwork} src={artwork} alt="" draggable={false} style={{rotate: `${turned}deg`}} />
      ) : (
        <div className={`disc-empty ${isLoading ? 'skeleton' : ''}`} />
      )}
      {isPopping && (
        <span className="pop" aria-hidden="true">
          <Icon name="heart" filled />
        </span>
      )}
    </button>
  );
};
