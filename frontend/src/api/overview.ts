/**
 * Overview endpoints: gateway health, aggregate stats and the live event feed
 * (contract section 2).
 */
import { request } from './client';
import type { AuditEvent, EventsQuery, Health, OverviewStats } from './types';

/** GET /v1/health: gateway status, version and enforcement mode. */
export function getHealth(signal?: AbortSignal): Promise<Health> {
  return request<Health>('/v1/health', { signal });
}

/** GET /v1/stats/overview: KPIs and breakdowns for the last `hours` hours. */
export function getOverviewStats(hours: number, signal?: AbortSignal): Promise<OverviewStats> {
  return request<OverviewStats>('/v1/stats/overview', { query: { hours }, signal });
}

/** GET /v1/events: newest audit events first. */
export function listEvents(query: EventsQuery = {}, signal?: AbortSignal): Promise<AuditEvent[]> {
  return request<AuditEvent[]>('/v1/events', {
    query: { limit: query.limit, after_id: query.after_id },
    signal,
  });
}
