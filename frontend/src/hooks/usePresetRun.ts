/**
 * usePresetRun: plays a real-life case's calls in order through the
 * Playground, in one fresh session, so multi-step attacks work as they
 * would for a real agent (read the poisoned email, then try to leak).
 *
 *   const preset = usePresetRun();
 *   preset.run(selectedPreset);               // every protection on
 *   preset.run(selectedPreset, layerState);   // "Run with my switches"
 *   preset.state.results   // one entry per call answered so far
 *
 * Behaviour:
 * - The first call starts a new session (no session_id); every later call
 *   reuses the id the backend returned, so taint, breaker and approvals see
 *   the whole story.
 * - Every case runs in the sandbox (`sandbox: true`), never on the real
 *   gateway: a case tells the same story every time, and rehearsing it
 *   twice cannot freeze a real agent (running the blocking cases twice on
 *   the real gateway tripped support-bot's circuit breaker). By default
 *   every protection is on; "Run with my switches" passes the page's layer
 *   switches, to show what a switched-off layer lets through.
 * - An older backend ignores `sandbox` and answers `isolated: false`; the
 *   state records that (`sandboxIgnored`) so the page can say so.
 * - A failing call (404/422/network) stops the run there and is shown on
 *   that call; later calls are not sent, because they depend on it.
 * - Starting another case cancels the one in flight (its replies are
 *   dropped) and forgets its sandbox session on the backend.
 * - Calls held on the real gateway refresh the sidebar's approvals badge.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isAbortError, toApiError } from '../api/client';
import { resetPlaygroundSession, sendPlaygroundCall } from '../api/playground';
import type { PlaygroundCallResponse, PlaygroundLayerKey, PlaygroundPreset, PlaygroundPresetCall } from '../api/types';
import { notifyApprovalsChanged } from '../lib/events';
import { logger } from '../lib/logger';
import type { LayerState } from '../lib/playgroundLayers';

export interface PresetCallResult {
  call: PlaygroundPresetCall;
  response: PlaygroundCallResponse | null;
  error: ApiError | null;
}

export interface PresetRunState {
  /** Bumped on every run: use it as the reveal hook's runKey. */
  runId: number;
  preset: PlaygroundPreset | null;
  results: PresetCallResult[];
  running: boolean;
  sessionId: string | null;
  /** Any call of this run ran in the sandbox. */
  isolated: boolean;
  /** Layers switched off for this run ("Run with my switches"); empty = every protection on. */
  layersOff: PlaygroundLayerKey[];
  /** The backend ran a call on the real gateway although the sandbox was asked for (older backend). */
  sandboxIgnored: boolean;
}

const EMPTY: PresetRunState = {
  runId: 0,
  preset: null,
  results: [],
  running: false,
  sessionId: null,
  isolated: false,
  layersOff: [],
  sandboxIgnored: false,
};

export interface UsePresetRunResult {
  state: PresetRunState;
  /** Without `layers` every protection is on; the run is always in the sandbox. */
  run: (preset: PlaygroundPreset, layers?: LayerState) => Promise<void>;
  clear: () => void;
}

/** Forget a sandbox session in the background; failure only matters for tidiness (it expires after 30 min). */
function forgetSandboxSession(sessionId: string): void {
  resetPlaygroundSession(sessionId).catch((error: unknown) => {
    logger.warn(`Could not forget playground session ${sessionId}`, toApiError(error).detail);
  });
}

export function usePresetRun(): UsePresetRunResult {
  const [state, setState] = useState<PresetRunState>(EMPTY);
  const controllerRef = useRef<AbortController | null>(null);
  // The previous run's session, so the next run can tidy it up.
  const previousRef = useRef<{ sessionId: string | null; isolated: boolean }>({ sessionId: null, isolated: false });

  useEffect(() => () => controllerRef.current?.abort(), []);

  const run = useCallback(async (preset: PlaygroundPreset, layers?: LayerState) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const previous = previousRef.current;
    if (previous.sessionId && previous.isolated) {
      forgetSandboxSession(previous.sessionId);
    }
    previousRef.current = { sessionId: null, isolated: false };

    const layersOff = layers
      ? (Object.entries(layers).filter(([, on]) => !on).map(([key]) => key) as PlaygroundLayerKey[])
      : [];
    setState((prev) => ({ ...EMPTY, runId: prev.runId + 1, preset, running: true, layersOff }));
    logger.info(
      `Playground: running case ${preset.id} (${preset.calls.length} calls) in the sandbox` +
        (layersOff.length > 0 ? ` with ${layersOff.join(', ')} off` : ''),
    );

    let sessionId: string | null = null;
    let heldOnRealGateway = false;

    for (const call of preset.calls) {
      let result: PresetCallResult;
      try {
        const response = await sendPlaygroundCall(
          {
            agent_id: call.agent_id,
            tool: call.tool,
            arguments: call.arguments,
            session_id: sessionId ?? undefined,
            layers,
            sandbox: true,
          },
          controller.signal,
        );
        if (controller.signal.aborted) {
          // A newer run started while this reply was in flight: it owns
          // previousRef now, so do not touch it.
          return;
        }
        sessionId = response.session_id;
        previousRef.current = {
          sessionId,
          isolated: previousRef.current.isolated || response.isolated,
        };
        heldOnRealGateway ||= response.approval_id !== null && !response.isolated;
        result = { call, response, error: null };
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          return;
        }
        // request() already logged ApiErrors; toApiError logs anything else.
        result = { call, response: null, error: toApiError(error) };
      }
      if (controller.signal.aborted) {
        return;
      }
      const latestSession: string | null = sessionId;
      setState((prev) => ({
        ...prev,
        results: [...prev.results, result],
        sessionId: latestSession,
        isolated: prev.isolated || (result.response?.isolated ?? false),
        sandboxIgnored: prev.sandboxIgnored || result.response?.isolated === false,
      }));
      if (result.error) {
        break;
      }
    }

    if (!controller.signal.aborted) {
      setState((prev) => ({ ...prev, running: false }));
      if (heldOnRealGateway) {
        notifyApprovalsChanged();
      }
    }
  }, []);

  const clear = useCallback(() => {
    controllerRef.current?.abort();
    setState((prev) => ({ ...EMPTY, runId: prev.runId + 1 }));
  }, []);

  return { state, run, clear };
}
