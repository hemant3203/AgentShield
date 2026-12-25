/**
 * useAction: wrap a mutation (approve, freeze, save policy...) with
 * pending / error state so buttons can disable themselves and show errors.
 *
 *   const save = useAction((yaml: string) => updatePolicy(agentId, yaml));
 *   <Button disabled={save.pending} onClick={() => save.run(text)}>Save</Button>
 *   {save.error && <ErrorState error={save.error} />}
 *
 * `run` resolves to the result, or `undefined` if the action failed, so the
 * caller does not need its own try/catch.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, toApiError } from '../api/client';

export interface UseActionResult<Args extends unknown[], R> {
  run: (...args: Args) => Promise<R | undefined>;
  /** Result of the last successful run (e.g. the audit verification result). */
  data: R | undefined;
  pending: boolean;
  error: ApiError | null;
  /**
   * Forget the last error and result, e.g. when the user edits the form
   * again, or to drop a secret (the one-time API key) from memory.
   */
  reset: () => void;
}

export function useAction<Args extends unknown[], R>(
  action: (...args: Args) => Promise<R>,
): UseActionResult<Args, R> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [data, setData] = useState<R | undefined>(undefined);
  // Keep the latest action without changing `run`'s identity every render.
  const actionRef = useRef(action);
  useEffect(() => {
    actionRef.current = action;
  }, [action]);

  const run = useCallback(async (...args: Args): Promise<R | undefined> => {
    setPending(true);
    setError(null);
    try {
      const result = await actionRef.current(...args);
      setData(result);
      return result;
    } catch (err) {
      // ApiErrors were logged by request(); toApiError logs anything else.
      setError(toApiError(err));
      return undefined;
    } finally {
      setPending(false);
    }
  }, []);

  const reset = useCallback(() => {
    setError(null);
    setData(undefined);
  }, []);

  return { run, data, pending, error, reset };
}
