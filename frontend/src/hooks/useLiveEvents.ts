/**
 * useLiveEvents: the "Live events" feed on the Overview screen.
 *
 * The first request loads the newest `limit` events. After that we poll
 * every `pollMs` with `after_id = newest id we have`, so each poll only
 * transfers events that are actually new (usually none), and merge them on
 * top of the list. The list is capped at `limit` rows.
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

/** Merge newest-first lists, dropping duplicates, newest first, at most `limit`. */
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
        const afterId = latestIdRef.current;
        const fresh = await listEvents(afterId > 0 ? { limit, after_id: afterId } : { limit }, signal);
        if (fresh.length > 0) {
          latestIdRef.current = Math.max(afterId, ...fresh.map((e) => e.id));
          logger.debug(`live events: ${fresh.length} new (after #${afterId})`);
          setEvents((current) => mergeEvents(fresh, current, limit));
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
