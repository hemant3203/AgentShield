/**
 * usePendingApprovals: the list of pending approval requests, shared by
 * every place that shows "how many are waiting" (sidebar badge, Overview
 * KPI and "Waiting for approval" card).
 *
 * All of them poll the same endpoint at the same interval AND refresh
 * immediately when an approval is decided on the Approvals screen (via
 * lib/events.ts), so the numbers on screen never disagree for long.
 */
import { useCallback, useEffect } from 'react';
import { listApprovals } from '../api/approvals';
import type { Approval } from '../api/types';
import { onApprovalsChanged } from '../lib/events';
import { useApi, type UseApiResult } from './useApi';

export const PENDING_APPROVALS_POLL_MS = 15_000;

export function usePendingApprovals(): UseApiResult<Approval[]> {
  const load = useCallback((signal: AbortSignal) => listApprovals('pending', signal), []);
  const pending = useApi(load, { pollMs: PENDING_APPROVALS_POLL_MS });
  const { refresh } = pending;

  useEffect(() => onApprovalsChanged(() => void refresh()), [refresh]);

  return pending;
}
