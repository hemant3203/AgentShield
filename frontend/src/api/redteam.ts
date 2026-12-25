/**
 * Red-team & evaluation endpoints (contract section 7).
 */
import { request } from './client';
import type { RedTeamReport } from './types';

/** GET /v1/redteam/report: latest stored report; 404 if the suite never ran. */
export function getRedTeamReport(signal?: AbortSignal): Promise<RedTeamReport> {
  return request<RedTeamReport>('/v1/redteam/report', { signal });
}

/**
 * POST /v1/redteam/run: runs every attack and benign case once per layer
 * configuration in an isolated in-memory gateway. Takes a few seconds.
 */
export function runRedTeamSuite(): Promise<RedTeamReport> {
  return request<RedTeamReport>('/v1/redteam/run', { method: 'POST' });
}
