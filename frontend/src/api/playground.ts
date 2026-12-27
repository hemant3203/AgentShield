/**
 * Playground endpoints (contract section 9, dev/test only).
 *
 * The playground lets anyone send a tool call as any agent and watch each
 * of the 8 checkpoints decide, optionally with some layers switched off.
 * Like the live demo (section 8), the backend mounts these routes only when
 * AGENTSHIELD_ENVIRONMENT is `dev` or `test`, so elsewhere every call
 * returns 404; the Playground screen checks `ApiError.isNotFound` on the
 * catalog to explain that instead of showing a generic error.
 *
 * Where a call runs is decided by the backend from `layers`: all on → the
 * real gateway (audited, visible in replay and approvals); any off → an
 * isolated sandbox copy, so the real system is never weakened.
 */
import { request } from './client';
import type {
  PlaygroundCallRequest,
  PlaygroundCallResponse,
  PlaygroundCatalog,
  PlaygroundLayerSwitches,
  PlaygroundPreset,
  PlaygroundSessionResetResponse,
} from './types';

/** GET /v1/playground/catalog: agents, tools (with parameters), layers and checkpoints. */
export function getPlaygroundCatalog(signal?: AbortSignal): Promise<PlaygroundCatalog> {
  return request<PlaygroundCatalog>('/v1/playground/catalog', { signal });
}

/** GET /v1/playground/presets: the real-life cases, one click each. */
export function listPlaygroundPresets(signal?: AbortSignal): Promise<PlaygroundPreset[]> {
  return request<PlaygroundPreset[]>('/v1/playground/presets', { signal });
}

/**
 * Only the switched-off layers, or undefined when everything is on.
 *
 * Sending `{policy: true, dlp: true, ...}` would mean the same as omitting
 * it, but leaving it out keeps the request minimal and makes it obvious in
 * the network tab that the call goes to the real gateway.
 */
export function offLayersOnly(layers: PlaygroundLayerSwitches): PlaygroundLayerSwitches | undefined {
  const off = Object.fromEntries(
    Object.entries(layers).filter(([, on]) => on === false),
  ) as PlaygroundLayerSwitches;
  return Object.keys(off).length > 0 ? off : undefined;
}

/**
 * POST /v1/playground/call.
 * 404 unknown agent or tool; 422 invalid arguments with a readable `detail`.
 * A frozen agent is not an error: it is a normal `blocked` decision at
 * checkpoint 2.
 */
export function sendPlaygroundCall(call: PlaygroundCallRequest, signal?: AbortSignal): Promise<PlaygroundCallResponse> {
  const body = {
    agent_id: call.agent_id,
    tool: call.tool,
    arguments: call.arguments,
    session_id: call.session_id,
    layers: call.layers ? offLayersOnly(call.layers) : undefined,
    // Only sent when asked for, so single calls stay byte-identical to before.
    sandbox: call.sandbox ? true : undefined,
  } satisfies PlaygroundCallRequest;
  return request<PlaygroundCallResponse>('/v1/playground/call', { method: 'POST', body, signal });
}

/**
 * POST /v1/playground/sessions/{id}/reset: forget an isolated (sandbox)
 * session. A no-op for real-gateway sessions, whose history is the audit
 * log and is deliberately never erased from here.
 */
export function resetPlaygroundSession(sessionId: string): Promise<PlaygroundSessionResetResponse> {
  return request<PlaygroundSessionResetResponse>(
    `/v1/playground/sessions/${encodeURIComponent(sessionId)}/reset`,
    { method: 'POST', body: {} },
  );
}
