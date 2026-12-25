/**
 * Approvals screen (/approvals and /approvals/:approvalId).
 *
 * High-risk tool calls (refunds over the limit, bulk email, flagged
 * sessions...) pause at pipeline step 5 until a person decides. This screen
 * is where that person decides.
 *
 * Data: one GET /v1/approvals (all statuses), refreshed every 10s, feeds the
 * filter pills + counts, the request list and the "Recent decisions" table.
 * Filtering happens client-side so switching pills is instant. The selected
 * request is in the URL so Overview and Slack links open it directly; a
 * request that is not in the list is fetched on its own (GET
 * /v1/approvals/{id}). The panels live in src/components/approvals/.
 */
import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getApproval, listApprovals } from '../api/approvals';
import type { Approval, ApprovalStatus } from '../api/types';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import SegmentedControl from '../components/SegmentedControl';
import Spinner from '../components/Spinner';
import ApprovalDetail from '../components/approvals/ApprovalDetail';
import RecentDecisions from '../components/approvals/RecentDecisions';
import RequestListItem from '../components/approvals/RequestListItem';
import { useApi } from '../hooks/useApi';
import { useNow } from '../hooks/useNow';
import { notifyApprovalsChanged } from '../lib/events';

const POLL_MS = 10_000;

const STATUSES: ApprovalStatus[] = ['pending', 'approved', 'denied', 'expired'];
const STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  expired: 'Expired',
};

function isStatus(value: string | null): value is ApprovalStatus {
  return value !== null && (STATUSES as string[]).includes(value);
}

export default function ApprovalsPage() {
  const { approvalId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  // Pill chosen by the user; ?status= lets links open a specific pill.
  const statusParam = searchParams.get('status');
  const [chosenFilter, setChosenFilter] = useState<ApprovalStatus>(isStatus(statusParam) ? statusParam : 'pending');

  const loadAll = useCallback((signal: AbortSignal) => listApprovals(undefined, signal), []);
  const all = useApi(loadAll, { pollMs: POLL_MS });
  const approvals = useMemo(() => all.data ?? [], [all.data]);

  const counts = useMemo(() => {
    const result: Record<ApprovalStatus, number> = { pending: 0, approved: 0, denied: 0, expired: 0 };
    for (const a of approvals) result[a.status] += 1;
    return result;
  }, [approvals]);

  // One clock for every countdown on the screen.
  const now = useNow();

  // The request named in the URL (deep link from Overview, Slack or a click).
  const inList = approvalId ? approvals.find((a) => a.id === approvalId) : undefined;
  // Not in the list (e.g. an old link): fetch that one request directly.
  const loadLinked = useCallback((signal: AbortSignal) => getApproval(approvalId ?? '', signal), [approvalId]);
  const single = useApi(loadLinked, { enabled: Boolean(approvalId) && !all.loading && !inList });
  const linked = inList ?? (single.data?.id === approvalId ? single.data : undefined);
  // When a request is selected, its status decides the active pill, so the
  // list on the left always contains the request shown on the right.
  const filter: ApprovalStatus = linked?.status ?? chosenFilter;

  // Pending: closest to expiring first. Others: newest first.
  const filtered = useMemo(() => {
    const list = approvals.filter((a) => a.status === filter);
    return filter === 'pending'
      ? list.sort((a, b) => a.expires_at.localeCompare(b.expires_at))
      : list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [approvals, filter]);

  const selected = linked ?? filtered[0];

  const replaceApproval = (updated: Approval) => {
    const exists = approvals.some((a) => a.id === updated.id);
    all.setData(exists ? approvals.map((a) => (a.id === updated.id ? updated : a)) : [updated, ...approvals]);
    notifyApprovalsChanged();
    // Keep the decided request selected (it has left the Pending list) so
    // the operator sees the confirmation banner.
    navigate(`/approvals/${encodeURIComponent(updated.id)}`, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Approvals"
        description="High-risk actions pause here until a person decides. Every decision is written to the audit log."
      />

      <SegmentedControl
        label="Filter by status"
        variant="pill"
        value={filter}
        onChange={(value) => {
          setChosenFilter(value);
          navigate('/approvals', { replace: true });
        }}
        options={STATUSES.map((status) => ({
          value: status,
          label:
            counts[status] > 0 || status === 'pending'
              ? `${STATUS_LABELS[status]} (${counts[status]})`
              : STATUS_LABELS[status],
        }))}
      />

      {all.loading ? (
        <Spinner label="Loading approvals…" showLabel />
      ) : all.error && !all.data ? (
        <ErrorState error={all.error} title="Could not load approvals" onRetry={all.reload} />
      ) : (
        <>
          <div className="flex flex-wrap items-start gap-6">
            <section
              aria-label={`${STATUS_LABELS[filter]} requests`}
              className="flex min-w-0 flex-1 basis-[280px] flex-col gap-2.5"
            >
              {filtered.length === 0 ? (
                <EmptyState
                  title={`No ${STATUS_LABELS[filter].toLowerCase()} requests`}
                  message={filter === 'pending' ? 'Nothing is waiting for a decision right now.' : undefined}
                />
              ) : (
                filtered.map((approval) => (
                  <RequestListItem
                    key={approval.id}
                    approval={approval}
                    selected={approval.id === selected?.id}
                    now={now}
                  />
                ))
              )}
            </section>

            <div className="flex min-w-0 flex-1 grow-[999] basis-[460px] flex-col">
              {approvalId && !linked ? (
                // No data and no error yet = the fetch is starting (avoids a
                // one-frame "not found" flash before the effect runs).
                single.loading || (!single.data && !single.error) ? (
                  <Spinner label="Loading the request…" showLabel />
                ) : single.error && !single.error.isNotFound ? (
                  <ErrorState error={single.error} title="Could not load the request" onRetry={single.reload} />
                ) : (
                  <EmptyState title="Approval not found" message={`There is no approval request ${approvalId}.`} />
                )
              ) : selected ? (
                // key: reset the note / lower-amount form when switching requests.
                <ApprovalDetail key={selected.id} approval={selected} onDecided={replaceApproval} now={now} />
              ) : null}
            </div>
          </div>

          <RecentDecisions approvals={approvals} />
        </>
      )}
    </>
  );
}
