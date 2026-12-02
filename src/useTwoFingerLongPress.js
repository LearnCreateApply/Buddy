import { useRef, useCallback } from 'react';

const DEFAULT_DURATION_MS = 600;
const DEFAULT_TOLERANCE_PX = 20;

/**
 * Fires `onTrigger` after a two-finger press held for `duration` ms without
 * either finger moving past `tolerance` px. A third finger, movement past
 * tolerance, or lifting a finger early all cancel it cleanly.
 *
 * Returns touch handlers meant to be spread/merged onto the same element
 * other touch logic (e.g. single-finger double-tap) is attached to.
 */
export function useTwoFingerLongPress(
  onTrigger,
  { duration = DEFAULT_DURATION_MS, tolerance = DEFAULT_TOLERANCE_PX } = {}
) {
  const timerRef = useRef(null);
  const startPosRef = useRef(null);

  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  }, []);

  const onTouchStart = useCallback(
    (e) => {
      if (e.touches.length === 2) {
        clear();
        startPosRef.current = Array.from(e.touches).map((t) => ({
          x: t.clientX,
          y: t.clientY,
        }));
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          onTrigger();
        }, duration);
      } else if (e.touches.length > 2) {
        // A third finger landing mid-gesture cancels it, rather than
        // risking a misfire from an incidental extra touch.
        clear();
      }
    },
    [onTrigger, duration, clear]
  );

  const onTouchMove = useCallback(
    (e) => {
      if (!timerRef.current) return;
      if (e.touches.length !== 2) {
        clear();
        return;
      }
      const moved = Array.from(e.touches).some((t, i) => {
        const start = startPosRef.current?.[i];
        if (!start) return false;
        return Math.hypot(t.clientX - start.x, t.clientY - start.y) > tolerance;
      });
      if (moved) clear();
    },
    [tolerance, clear]
  );

  const onTouchEnd = useCallback(
    (e) => {
      if (e.touches.length < 2) clear();
    },
    [clear]
  );

  const onTouchCancel = useCallback(() => clear(), [clear]);

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, cancel: clear };
}
