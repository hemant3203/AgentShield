/**
 * useStaggeredReveal: show the items of a list one by one, like a replay.
 *
 * The Live demo uses it to play each tool call of an attack with a short
 * pause, so an audience can follow the story step by step instead of
 * reading a finished table.
 *
 *   const reveal = useStaggeredReveal({ total: steps.length, runKey: runId, active: !!result });
 *   steps.slice(0, reveal.shown)   // render only what has been revealed
 *   reveal.done                    // every item is visible
 *   reveal.revealAll()             // "Show all" button
 *
 * Behaviour:
 * - Nothing is revealed until `active` is true (e.g. until the response
 *   arrived, or until the other column finished playing).
 * - A new `runKey` starts again from zero.
 * - Users who ask the OS for reduced motion (`prefers-reduced-motion`) get
 *   every item at once: no timed animation at all.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { onMediaQueryChange } from '../lib/mediaQuery';

/** Pause between two items; long enough to read a line out loud. */
export const DEFAULT_REVEAL_INTERVAL_MS = 600;

/** The first item appears almost at once so the screen does not look stuck. */
const FIRST_ITEM_DELAY_MS = 150;

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void): () => void {
  // The helper falls back to addListener on Safari < 14.
  return onMediaQueryChange(window.matchMedia(REDUCED_MOTION_QUERY), onChange);
}

function getReducedMotion(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** True when the user asked the OS to minimise animations. Follows live changes. */
export function usePrefersReducedMotion(): boolean {
  // The server snapshot is never used (no SSR) but the API requires one.
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => false);
}

export interface StaggeredRevealOptions {
  /** Number of items to reveal. */
  total: number;
  /** Change it to restart the reveal (e.g. a run counter). */
  runKey: string | number;
  /** Start revealing only when true. Default true. */
  active?: boolean;
  intervalMs?: number;
}

export interface StaggeredReveal {
  /** How many items are visible now (0..total). */
  shown: number;
  /** All items are visible (false while inactive, unless total is 0). */
  done: boolean;
  /** Skip the animation and show everything (once active). */
  revealAll: () => void;
}

interface RevealState {
  runKey: string | number;
  count: number;
  skipped: boolean;
}

export function useStaggeredReveal({
  total,
  runKey,
  active = true,
  intervalMs = DEFAULT_REVEAL_INTERVAL_MS,
}: StaggeredRevealOptions): StaggeredReveal {
  const reducedMotion = usePrefersReducedMotion();
  const [state, setState] = useState<RevealState>({ runKey, count: 0, skipped: false });

  // A new run restarts from zero. Resetting during render (instead of in an
  // effect) means React never paints the old count with the new run's items.
  let current = state;
  if (state.runKey !== runKey) {
    current = { runKey, count: 0, skipped: false };
    setState(current);
  }

  const instant = reducedMotion || current.skipped;
  const { count } = current;

  useEffect(() => {
    if (!active || instant || count >= total) {
      return undefined;
    }
    const timer = window.setTimeout(
      () => setState((prev) => ({ ...prev, count: prev.count + 1 })),
      count === 0 ? FIRST_ITEM_DELAY_MS : intervalMs,
    );
    return () => window.clearTimeout(timer);
  }, [active, instant, count, total, intervalMs]);

  const revealAll = useCallback(() => setState((prev) => ({ ...prev, skipped: true })), []);

  const shown = !active ? 0 : instant ? total : Math.min(count, total);
  return { shown, done: active && shown >= total, revealAll };
}
