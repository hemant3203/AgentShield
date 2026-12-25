/**
 * usePolling: run a callback every `intervalMs` while the component is mounted.
 *
 * Design notes:
 * - The latest callback is kept in a ref, so a new callback identity on each
 *   render does not restart the timer (the interval only resets when
 *   `intervalMs` or `enabled` change).
 * - Ticks are skipped while the browser tab is hidden, so a dashboard left
 *   open in a background tab does not hammer the gateway. When the tab
 *   becomes visible again we poll once immediately so the data is fresh.
 * - The interval and the visibility listener are removed on unmount.
 */
import { useEffect, useRef } from 'react';

export function usePolling(
  callback: () => void | Promise<void>,
  intervalMs: number | null,
  enabled = true,
): void {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled || intervalMs === null || intervalMs <= 0) {
      return undefined;
    }

    const tick = () => {
      if (document.visibilityState === 'hidden') {
        return;
      }
      void savedCallback.current();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void savedCallback.current();
      }
    };

    const id = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [intervalMs, enabled]);
}
