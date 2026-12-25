/**
 * Human-in-the-loop approval endpoints (contract section 5).
 */
import { DASHBOARD_ACTOR, request } from './client';
import type { Approval, ApprovalStatus, ApproveRequest, DenyRequest } from './types';

function approvalPath(id: string, suffix = ''): string {
  return `/v1/approvals/${encodeURIComponent(id)}${suffix}`;
}

/**
 * GET /v1/approvals: optionally filtered by status. The backend marks
 * timed-out requests as `expired` lazily when they are read.
 */
export function listApprovals(status?: ApprovalStatus, signal?: AbortSignal): Promise<Approval[]> {
  return request<Approval[]>('/v1/approvals', { query: { status }, signal });
}

/** GET /v1/approvals/{id} */
export function getApproval(id: string, signal?: AbortSignal): Promise<Approval> {
  return request<Approval>(approvalPath(id), { signal });
}

/**
 * POST /v1/approvals/{id}/approve: executes the paused tool call.
 * `overrideAmount` approves a lower amount than requested (never higher).
 * Returns 409 if the approval is no longer pending.
 */
export function approveApproval(id: string, note?: string, overrideAmount?: number): Promise<Approval> {
  const body: ApproveRequest = { decided_by: DASHBOARD_ACTOR };
  if (note) {
    body.note = note;
  }
  if (overrideAmount !== undefined) {
    body.override_arguments = { amount: overrideAmount };
  }
  return request<Approval>(approvalPath(id, '/approve'), { method: 'POST', body });
}

/** POST /v1/approvals/{id}/deny. Returns 409 if the approval is no longer pending. */
export function denyApproval(id: string, note?: string): Promise<Approval> {
  const body: DenyRequest = { decided_by: DASHBOARD_ACTOR };
  if (note) {
    body.note = note;
  }
  return request<Approval>(approvalPath(id, '/deny'), { method: 'POST', body });
}
