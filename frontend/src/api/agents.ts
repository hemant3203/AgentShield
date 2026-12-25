/**
 * Agent registry, policy and kill-switch endpoints (contract section 4).
 */
import { DASHBOARD_ACTOR, request } from './client';
import type {
  Agent,
  AgentCreateRequest,
  AgentCreateResponse,
  FreezeAllResponse,
  FreezeRequest,
  JsonObject,
  PolicyUpdateRequest,
  PolicyVersion,
  SimulateRequest,
  SimulateResponse,
  UnfreezeRequest,
} from './types';

// Request bodies use `satisfies <XRequest>` so the compiler checks them
// against the contract types in types.ts (a typo'd or missing field fails
// the build instead of reaching the backend).

function agentPath(agentId: string, suffix = ''): string {
  return `/v1/agents/${encodeURIComponent(agentId)}${suffix}`;
}

/** GET /v1/agents */
export function listAgents(signal?: AbortSignal): Promise<Agent[]> {
  return request<Agent[]>('/v1/agents', { signal });
}

/** GET /v1/agents/{id} */
export function getAgent(agentId: string, signal?: AbortSignal): Promise<Agent> {
  return request<Agent>(agentPath(agentId), { signal });
}

/**
 * POST /v1/agents: registers an agent with a default deny-all policy.
 * The returned `api_key` is shown once and cannot be fetched again.
 */
export function createAgent(body: AgentCreateRequest): Promise<AgentCreateResponse> {
  return request<AgentCreateResponse>('/v1/agents', { method: 'POST', body });
}

/** GET /v1/agents/{id}/policy: the current policy version (YAML + parsed). */
export function getPolicy(agentId: string, signal?: AbortSignal): Promise<PolicyVersion> {
  return request<PolicyVersion>(agentPath(agentId, '/policy'), { signal });
}

/**
 * PUT /v1/agents/{id}/policy: saves the YAML as version N+1.
 * Rejects invalid YAML with 422 and a `detail` we show inline in the editor.
 */
export function updatePolicy(agentId: string, yaml: string, updatedBy = DASHBOARD_ACTOR): Promise<PolicyVersion> {
  return request<PolicyVersion>(agentPath(agentId, '/policy'), {
    method: 'PUT',
    body: { yaml, updated_by: updatedBy } satisfies PolicyUpdateRequest,
  });
}

/** POST /v1/agents/{id}/freeze: kill switch for one agent. */
export function freezeAgent(agentId: string, reason: string): Promise<Agent> {
  return request<Agent>(agentPath(agentId, '/freeze'), {
    method: 'POST',
    body: { reason, actor: DASHBOARD_ACTOR } satisfies FreezeRequest,
  });
}

/** POST /v1/agents/{id}/unfreeze */
export function unfreezeAgent(agentId: string): Promise<Agent> {
  return request<Agent>(agentPath(agentId, '/unfreeze'), {
    method: 'POST',
    body: { actor: DASHBOARD_ACTOR } satisfies UnfreezeRequest,
  });
}

/** POST /v1/agents/freeze-all: emergency stop for every agent. */
export function freezeAllAgents(reason: string): Promise<FreezeAllResponse> {
  return request<FreezeAllResponse>('/v1/agents/freeze-all', {
    method: 'POST',
    body: { reason, actor: DASHBOARD_ACTOR } satisfies FreezeRequest,
  });
}

/** POST /v1/policy/simulate: dry-runs steps 2-5; nothing executes and nothing is audited. */
export function simulatePolicy(agentId: string, tool: string, args: JsonObject): Promise<SimulateResponse> {
  return request<SimulateResponse>('/v1/policy/simulate', {
    method: 'POST',
    body: { agent_id: agentId, tool, arguments: args } satisfies SimulateRequest,
  });
}
