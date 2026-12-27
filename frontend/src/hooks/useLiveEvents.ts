/**
 * useLiveEvents: the "Live events" feed on the Overview screen.
 *
 * The first request loads the newest `limit` events (newest first). After
 * that we poll every `pollMs` with `after_id = newest id we have`; the API
 * then returns only newer events, OLDEST first, one page of `limit` at a time
 * (see docs/api-contract.md, GET /v1/events). A full page means more may be
 * waiting, so we keep fetching (up to MAX_CATCH_UP_PAGES) within one tick
 * instead of falling behind during a burst such as a red-team run.
 * Everything is merged and re-sorted newest first, capped at `limit` rows.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isAbortError, toApiError } from '../api/client';
import { listEvents } from '../api/overview';
import type { AuditEvent } from '../api/types';
import { logger } from '../lib/logger';
import { usePolling } from './usePolling';

interface LiveEvents {
  events: AuditEvent[];
  loading: boolean;
  /** Last polling error; cleared by the next successful poll. */
  error: ApiError | null;
}

/**
 * Bound on catch-up pages per tick, so a flood of events cannot keep one
 * poll running forever; the next tick simply continues from where we stopped.
 */
const MAX_CATCH_UP_PAGES = 5;

/** Merge event lists in any order, dropping duplicates, newest first, at most `limit`. */
function mergeEvents(incoming: AuditEvent[], current: AuditEvent[], limit: number): AuditEvent[] {
  const seen = new Set<number>();
  const merged: AuditEvent[] = [];
  for (const event of [...incoming, ...current]) {
    if (!seen.has(event.id)) {
      seen.add(event.id);
      merged.push(event);
    }
  }
  return merged.sort((a, b) => b.id - a.id).slice(0, limit);
}

export function useLiveEvents(limit = 20, pollMs = 3000): LiveEvents {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  // Highest id seen so far; a ref because polling must not re-create the timer.
  const latestIdRef = useRef(0);
  const inFlightRef = useRef(false);
  // One controller for the lifetime of the component: unmounting aborts
  // whatever request is in flight so no state is set afterwards.
  const controllerRef = useRef<AbortController | null>(null);

  const poll = useCallback(
    async () => {
      const signal = controllerRef.current?.signal;
      if (!signal || signal.aborted) {
        return;
      }
      // Skip a tick if the previous poll is still running (slow backend).
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      try {
        for (let page = 0; page < MAX_CATCH_UP_PAGES; page += 1) {
          const afterId = latestIdRef.current;
          const fresh = await listEvents(afterId > 0 ? { limit, after_id: afterId } : { limit }, signal);
          if (fresh.length > 0) {
            latestIdRef.current = Math.max(afterId, ...fresh.map((e) => e.id));
            logger.debug(`live events: ${fresh.length} new (after #${afterId})`);
            setEvents((current) => mergeEvents(fresh, current, limit));
          }
          // First load is a single "newest N" page; while polling, only a
          // full page means more events are still waiting.
          if (afterId === 0 || fresh.length < limit) {
            break;
          }
        }
        setError(null);
      } catch (err) {
        if (!isAbortError(err)) {
          setError(toApiError(err));
        }
      } finally {
        if (!signal.aborted) {
          inFlightRef.current = false;
          setLoading(false);
        }
      }
    },
    [limit],
  );

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    inFlightRef.current = false;
    void poll();
    return () => {
      controller.abort();
      // Let the next mount (React StrictMode mounts twice in dev) start
      // immediately instead of waiting for the aborted request to settle.
      inFlightRef.current = false;
    };
  }, [poll]);

  usePolling(() => poll(), pollMs);

  return { events, loading, error };
}
