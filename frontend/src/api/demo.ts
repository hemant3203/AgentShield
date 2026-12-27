/**
 * Live demo endpoints (contract section 8, dev/test only).
 *
 * The backend mounts these routes only when AGENTSHIELD_ENVIRONMENT is `dev`
 * or `test`, so in production every call returns 404. The Live demo screen
 * checks `ApiError.isNotFound` on the scenario list to explain that, instead
 * of showing a generic error.
 */
import { request } from './client';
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
 * screen asks for confirmation first.
 */
export function resetDemo(): Promise<DemoResetResponse> {
  return request<DemoResetResponse>('/v1/demo/reset', { method: 'POST', body: {} });
}
