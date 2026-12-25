/**
 * Session replay and audit-chain endpoints (contract section 3).
 */
import { request } from './client';
import type { AuditEvent, AuditVerifyResult, SessionDetail, SessionSummary } from './types';

/** GET /v1/sessions: most recent sessions with per-session decision counts. */
export function listSessions(limit = 20, signal?: AbortSignal): Promise<SessionSummary[]> {
  return request<SessionSummary[]>('/v1/sessions', { query: { limit }, signal });
}

/** GET /v1/sessions/{id}: one session with its events, oldest first. 404 if unknown. */
export function getSession(sessionId: string, signal?: AbortSignal): Promise<SessionDetail> {
  return request<SessionDetail>(`/v1/sessions/${encodeURIComponent(sessionId)}`, { signal });
}

/** GET /v1/audit/verify: recompute the SHA-256 hash chain over the whole log. */
export function verifyAuditChain(signal?: AbortSignal): Promise<AuditVerifyResult> {
  return request<AuditVerifyResult>('/v1/audit/verify', { signal });
}

/** GET /v1/audit/entries/{id}: one audit entry. */
export function getAuditEntry(id: number, signal?: AbortSignal): Promise<AuditEvent> {
  return request<AuditEvent>(`/v1/audit/entries/${id}`, { signal });
}
