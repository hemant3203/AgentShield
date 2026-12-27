/**
 * Live demo endpoints (contract section 8, dev/test only).
 *
 * The backend mounts these routes only when AGENTSHIELD_ENVIRONMENT is `dev`
 * or `test`, so in production every call returns 404. The Live demo screen
 * checks `ApiError.isNotFound` on the scenario list to explain that, instead
 * of showing a generic error.
 */
import { type ApiError, request } from './client';
import type {
  DemoResetResponse,
  DemoRunRequest,
  DemoRunResult,
  DemoScanRequest,
  DemoScanResult,
  DemoScenario,
} from './types';

/** Longest text POST /v1/demo/scan accepts (the backend answers 422 above). */
export const DEMO_SCAN_MAX_CHARS = 20_000;

/** Shown when the backend refuses a run or reset because another one is still going. */
export const DEMO_BUSY_MESSAGE = 'Another demo run is in progress, try again in a moment.';

/**
 * Inline text for a 409 from a demo run or reset, or null for any other
 * error. The backend answers 409 in two cases:
 * - a protected run or a reset is already running (detail "another demo
 *   run is in progress"), e.g. from a second browser tab: we show a calm
 *   "try again" sentence instead of a red error;
 * - the scenario's agent no longer exists: the detail already tells the
 *   presenter to reset the demo, so it is shown as is.
 */
export function demoConflictMessage(error: ApiError | null): string | null {
  if (!error || error.status !== 409) {
    return null;
  }
  return /in progress/i.test(error.detail) ? DEMO_BUSY_MESSAGE : error.detail;
}

/** GET /v1/demo/scenarios: the scripted attacks, in presentation order. */
export function listDemoScenarios(signal?: AbortSignal): Promise<DemoScenario[]> {
  return request<DemoScenario[]>('/v1/demo/scenarios', { signal });
}

/**
 * POST /v1/demo/scenarios/{id}/run.
 * `isProtected: false` runs on an isolated throw-away gateway with every layer
 * off (nothing is audited, session_id is null); `true` runs on the real
 * gateway, so the calls show up in live events, replay and approvals.
 * (`protected` is a reserved word in strict mode, hence the parameter name.)
 * 409 while a protected run or a reset is already in progress.
 */
export function runDemoScenario(id: string, isProtected: boolean, signal?: AbortSignal): Promise<DemoRunResult> {
  const body = { protected: isProtected } satisfies DemoRunRequest;
  return request<DemoRunResult>(`/v1/demo/scenarios/${encodeURIComponent(id)}/run`, {
    method: 'POST',
    body,
    signal,
  });
}

/** POST /v1/demo/scan: score any text with the gateway's injection and DLP guards. */
export function scanDemoText(text: string, signal?: AbortSignal): Promise<DemoScanResult> {
  const body = { text } satisfies DemoScanRequest;
  return request<DemoScanResult>('/v1/demo/scan', { method: 'POST', body, signal });
}

/**
 * POST /v1/demo/reset: wipes the audit log, approvals, policy versions,
 * agents and tool pins, then re-seeds the demo agents. Destructive: the
 * screen asks for confirmation first. 409 while a protected run or another
 * reset is in progress.
 */
export function resetDemo(): Promise<DemoResetResponse> {
  return request<DemoResetResponse>('/v1/demo/reset', { method: 'POST', body: {} });
}
