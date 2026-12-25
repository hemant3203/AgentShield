/**
 * Tool registry and description-pinning endpoints (contract section 6).
 *
 * A tool's description is hashed when approved ("pinned"). If the
 * description changes later (an MCP "rug pull"), calls are blocked until an
 * operator re-approves it with `pinTool`.
 */
import { DASHBOARD_ACTOR, request } from './client';
import type { PinRequest, ToolInfo } from './types';

/** GET /v1/tools */
export function listTools(signal?: AbortSignal): Promise<ToolInfo[]> {
  return request<ToolInfo[]>('/v1/tools', { signal });
}

/** POST /v1/tools/{name}/pin: re-approve the tool's current description. */
export function pinTool(name: string): Promise<ToolInfo> {
  return request<ToolInfo>(`/v1/tools/${encodeURIComponent(name)}/pin`, {
    method: 'POST',
    body: { actor: DASHBOARD_ACTOR } satisfies PinRequest,
  });
}
