/**
 * useDemoRun: runs one demo scenario twice, the way the Live demo tells the
 * story: first without protection, then through AgentShield.
 *
 *   const demo = useDemoRun();
 *   demo.launch('data-exfiltration');
 *   demo.state.unprotected / demo.state.protected   // DemoRunResult | null
 *
 * Why sequential and not in parallel: the audience watches the left column
 * first; running the protected side second also keeps the real gateway's
 * live events in the same order as on screen.
 *
 * Each launch gets a run id. Responses from an older run (the presenter
 * clicked "Run again" or picked another scenario) are dropped, and the
 * in-flight request is aborted, so a slow reply can never overwrite a newer
 * run. A failure on the unprotected side does not stop the protected run:
 * the protected side is the point of the demo. A 409 does stop it: the
 * backend is busy (or needs a reset), so the second request would fail too.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isAbortError, toApiError } from '../api/client';
import { demoConflictMessage, runDemoScenario } from '../api/demo';
import type { DemoRunResult } from '../api/types';
import { notifyApprovalsChanged } from '../lib/events';
import { logger } from '../lib/logger';

export type DemoSide = 'unprotected' | 'protected';

export interface DemoRunState {
  /** 0 before the first launch; changes on every launch (restarts the reveal). */
  runId: number;
  scenarioId: string | null;
  /** Which request is in flight, or null when idle. */
  pendingSide: DemoSide | null;
  unprotected: DemoRunResult | null;
  protected: DemoRunResult | null;
  unprotectedError: ApiError | null;
  protectedError: ApiError | null;
  /**
   * Set when the backend answered 409 (another run or a reset is in
   * progress, or the demo agent is missing). The run stops there and the
   * page shows this text inline instead of a per-column error.
   */
  conflict: string | null;
}

const IDLE: DemoRunState = {
  runId: 0,
  scenarioId: null,
  pendingSide: null,
  unprotected: null,
  protected: null,
  unprotectedError: null,
  protectedError: null,
  conflict: null,
};

export interface UseDemoRunResult {
  state: DemoRunState;
  running: boolean;
  launch: (scenarioId: string) => Promise<void>;
  /** Forget the current run (e.g. another scenario was picked) and abort it. */
  clear: () => void;
}

export function useDemoRun(): UseDemoRunResult {
  const [state, setState] = useState<DemoRunState>(IDLE);
  const runIdRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  // Abort whatever is in flight when the page unmounts.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const clear = useCallback(() => {
    controllerRef.current?.abort();
    runIdRef.current += 1;
    setState({ ...IDLE, runId: runIdRef.current });
  }, []);

  const launch = useCallback(async (scenarioId: string) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    runIdRef.current += 1;
    const runId = runIdRef.current;
    const isCurrent = () => runIdRef.current === runId;

    setState({ ...IDLE, runId, scenarioId, pendingSide: 'unprotected' });
    logger.info(`Live demo: launching "${scenarioId}" (run ${runId})`);

    // 1. Without AgentShield: isolated gateway, every layer off, not audited.
    let unprotectedSucceeded: boolean | null = null;
    try {
      const result = await runDemoScenario(scenarioId, false, controller.signal);
      if (!isCurrent()) return;
      unprotectedSucceeded = result.attacker_succeeded;
      setState((prev) => ({ ...prev, unprotected: result, pendingSide: 'protected' }));
    } catch (error) {
      if (!isCurrent() || isAbortError(error)) return;
      const apiError = toApiError(error);
      const conflict = demoConflictMessage(apiError);
      if (conflict) {
        logger.info(`Live demo: run of "${scenarioId}" refused (409): ${apiError.detail}`);
        setState((prev) => ({ ...prev, conflict, pendingSide: null }));
        return;
      }
      setState((prev) => ({ ...prev, unprotectedError: apiError, pendingSide: 'protected' }));
    }

    // 2. With AgentShield: the real gateway (live events, replay, approvals).
    try {
      const result = await runDemoScenario(scenarioId, true, controller.signal);
      if (!isCurrent()) return;
      setState((prev) => ({ ...prev, protected: result, pendingSide: null }));
      logger.info(
        `Live demo: "${scenarioId}" done; attacker succeeded without protection: ` +
          `${String(unprotectedSucceeded ?? 'n/a')}, with: ${String(result.attacker_succeeded)}`,
      );
      // A protected run can create a pending approval (refund-fraud): update
      // the sidebar badge now instead of at its next poll.
      notifyApprovalsChanged();
    } catch (error) {
      if (!isCurrent() || isAbortError(error)) return;
      const apiError = toApiError(error);
      const conflict = demoConflictMessage(apiError);
      if (conflict) {
        logger.info(`Live demo: protected run of "${scenarioId}" refused (409): ${apiError.detail}`);
        setState((prev) => ({ ...prev, conflict, pendingSide: null }));
        return;
      }
      setState((prev) => ({ ...prev, protectedError: apiError, pendingSide: null }));
    }
  }, []);

  return { state, running: state.pendingSide !== null, launch, clear };
}
