import {useEffect, useRef} from 'react';

/** Let go further than this share of the sheet's height, or faster than this in px per ms, and it closes. */
const CLOSE_SHARE = 0.3;
const CLOSE_SPEED = 0.3;
/** A quick flick still has to be one, not a tap that slipped. */
const FLICK_MIN_PX = 24;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

export const isClosing = (movedPx: number, speed: number, height: number) =>
  movedPx > height * CLOSE_SHARE || (movedPx > FLICK_MIN_PX && speed > CLOSE_SPEED);

/**
 * A sheet that follows the finger down and closes, like iOS's. From its bar at any time, from its content only once
 * that is scrolled to its top. Its backdrop is the element before it. Without onClose, nothing moves.
 */
export const useSwipeDown = <Sheet extends HTMLElement>(onClose: (() => void) | undefined) => {
  const sheetRef = useRef<Sheet>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const canClose = Boolean(onClose);

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || !canClose) return;

    const backdrop = sheet.previousElementSibling as HTMLElement | null;
    let start: {x: number; y: number} | null = null;
    let last = {y: 0, at: 0};
    let isDragging = false;
    let movedPx = 0;
    let speed = 0;

    const place = (offsetPx: number) => {
      sheet.style.transform = offsetPx ? `translateY(${offsetPx}px)` : '';
      if (backdrop) backdrop.style.opacity = offsetPx ? String(1 - offsetPx / sheet.offsetHeight) : '';
    };

    const slide = (toPx: number, whenDone?: () => void) => {
      const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const timing = {duration: isStill ? 0 : 260, easing: EASE};
      const from = movedPx;
      const opacityAt = (offsetPx: number) => 1 - offsetPx / sheet.offsetHeight;

      place(toPx);
      backdrop?.animate([{opacity: opacityAt(from)}, {opacity: opacityAt(toPx)}], timing);
      const sliding = sheet.animate(
        [{transform: `translateY(${from}px)`}, {transform: `translateY(${toPx}px)`}],
        timing,
      );
      if (whenDone) sliding.onfinish = whenDone;
    };

    const onStart = (event: TouchEvent) => {
      const isFromBar = Boolean((event.target as HTMLElement).closest?.('.sheet-bar'));
      const touch = event.touches[0];
      start =
        1 === event.touches.length && (isFromBar || sheet.scrollTop <= 0) ? {x: touch.clientX, y: touch.clientY} : null;
      last = {y: touch.clientY, at: event.timeStamp};
      movedPx = 0;
      speed = 0;
    };

    const onMove = (event: TouchEvent) => {
      if (!start) return;

      const touch = event.touches[0];
      const downPx = touch.clientY - start.y;

      // the first move tells: down closes, anything else is the content's own scroll
      if (!isDragging) {
        if (downPx <= Math.abs(touch.clientX - start.x) || !event.cancelable) {
          start = null;

          return;
        }

        isDragging = true;
        // still sliding up: the finger takes over
        sheet.style.animation = 'none';
      }

      event.preventDefault();
      // smoothed, as a finger slows down a little when it lifts
      speed = (speed + (touch.clientY - last.y) / Math.max(1, event.timeStamp - last.at)) / 2;
      last = {y: touch.clientY, at: event.timeStamp};
      movedPx = Math.max(0, downPx);
      place(movedPx);
    };

    const onEnd = (event: TouchEvent) => {
      start = null;
      if (!isDragging) return;

      isDragging = false;
      const isHeld = event.timeStamp - last.at > 100;

      if ('touchend' === event.type && isClosing(movedPx, isHeld ? 0 : speed, sheet.offsetHeight)) {
        slide(sheet.offsetHeight, () => close.current?.());
      } else {
        slide(0);
      }
    };

    sheet.addEventListener('touchstart', onStart, {passive: true});
    // not passive: a sheet being dragged must not scroll too
    sheet.addEventListener('touchmove', onMove, {passive: false});
    sheet.addEventListener('touchend', onEnd);
    sheet.addEventListener('touchcancel', onEnd);

    return () => {
      sheet.removeEventListener('touchstart', onStart);
      sheet.removeEventListener('touchmove', onMove);
      sheet.removeEventListener('touchend', onEnd);
      sheet.removeEventListener('touchcancel', onEnd);
    };
  }, [canClose]);

  return sheetRef;
};
