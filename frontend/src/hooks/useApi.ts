/**
 * useApi: load data from the API with loading / error state, optional polling
 * and cancellation.
 *
 * Usage (wrap the fetcher in useCallback so it only changes when its inputs do):
 *
 *   const load = useCallback((signal: AbortSignal) => getSession(id, signal), [id]);
 *   const { data, error, loading, reload } = useApi(load, { pollMs: 3000 });
 *
 * Behaviour:
 * - When `fetcher` changes (e.g. a new session id) the old request is aborted
 *   and state resets, so we never show data for the wrong entity.
 * - Poll refreshes are "background" requests: they keep the previous data on
 *   screen (no spinner flicker) and only replace it when the new response
 *   arrives. A failed background refresh keeps the data and sets `error`, so
 *   pages can show "showing last known data" instead of a blank screen.
 * - Responses that arrive after a newer request started are dropped
 *   (the older request is aborted), so out-of-order replies cannot win.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isAbortError, toApiError } from '../api/client';
import { usePolling } from './usePolling';

export type Fetcher<T> = (signal: AbortSignal) => Promise<T>;

export interface UseApiOptions {
  /** Refresh in the background every N ms. Omit for a one-off load. */
  pollMs?: number;
  /** Set to false to skip loading (e.g. no id selected yet). Default true. */
  enabled?: boolean;
}

export interface UseApiResult<T> {
  data: T | null;
  error: ApiError | null;
  /** True only while there is no data yet or during an explicit reload. */
  loading: boolean;
  /** Reload and show the loading state. */
  reload: () => Promise<void>;
  /** Reload in the background, keeping current data on screen. */
  refresh: () => Promise<void>;
  /** Replace data locally, e.g. with the response of a mutation (aborts an in-flight poll). */
  setData: (data: T) => void;
}

interface State<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
}

export function useApi<T>(fetcher: Fetcher<T>, options: UseApiOptions = {}): UseApiResult<T> {
  const { pollMs, enabled = true } = options;
  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: enabled });
  const controllerRef = useRef<AbortController | null>(null);

  const run = useCallback(
    async (background: boolean) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      if (!background) {
        setState((prev) => ({ ...prev, loading: true }));
      }
      try {
        const data = await fetcher(controller.signal);
        if (!controller.signal.aborted) {
          setState({ data, error: null, loading: false });
        }
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          return;
        }
        // toApiError() passes ApiErrors through (request() logged them) and
        // logs anything unexpected; keep the last good data on screen.
        setState((prev) => ({ data: prev.data, error: toApiError(error), loading: false }));
      }
    },
    [fetcher],
  );

  useEffect(() => {
    if (!enabled) {
      setState({ data: null, error: null, loading: false });
      return undefined;
    }
    setState({ data: null, error: null, loading: true });
    void run(false);
    return () => controllerRef.current?.abort();
  }, [run, enabled]);

  usePolling(() => run(true), pollMs ?? null, enabled && pollMs !== undefined);

  const reload = useCallback(() => run(false), [run]);
  const refresh = useCallback(() => run(true), [run]);
  const setData = useCallback((data: T) => {
    // Cancel any poll that is still in flight: it was sent before the
    // mutation and would otherwise overwrite the fresh data with stale data.
    controllerRef.current?.abort();
    setState({ data, error: null, loading: false });
  }, []);

  return { ...state, reload, refresh, setData };
}
