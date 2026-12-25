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
 * request is in the URL so Overview and Slack links open it directly.
 */
import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getPolicy } from '../api/agents';
import { approveApproval, denyApproval, listApprovals } from '../api/approvals';
import type { Approval, ApprovalStatus } from '../api/types';
import Badge from '../components/Badge';
import Button from '../components/Button';
import Card from '../components/Card';
import DecisionBadge from '../components/DecisionBadge';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import SegmentedControl from '../components/SegmentedControl';
import Spinner from '../components/Spinner';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { useNow } from '../hooks/useNow';
import { describeAction, describeRequest, getAmount, msUntilExpiry } from '../lib/approval';
import { notifyApprovalsChanged } from '../lib/events';
import { NO_VALUE, formatCountdown, formatInr, formatShortTime, formatTime } from '../lib/format';

const POLL_MS = 10_000;
const RECENT_LIMIT = 10;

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

  // The request named in the URL (deep link from Overview, Slack or a click).
  const linked = approvalId ? approvals.find((a) => a.id === approvalId) : undefined;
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
    all.setData(approvals.map((a) => (a.id === updated.id ? updated : a)));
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
                  <RequestListItem key={approval.id} approval={approval} selected={approval.id === selected?.id} />
                ))
              )}
            </section>

            <div className="flex min-w-0 flex-1 grow-[999] basis-[460px] flex-col">
              {approvalId && !linked ? (
                <EmptyState title="Approval not found" message={`There is no approval request ${approvalId}.`} />
              ) : selected ? (
                // key: reset the note / lower-amount form when switching requests.
                <ApprovalDetail key={selected.id} approval={selected} onDecided={replaceApproval} />
              ) : null}
            </div>
          </div>

          <RecentDecisions approvals={approvals} />
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Request list
// ---------------------------------------------------------------------------

function RequestListItem({ approval, selected }: { approval: Approval; selected: boolean }) {
  const now = useNow();
  const left = msUntilExpiry(approval, now);

  return (
    <Link
      to={`/approvals/${encodeURIComponent(approval.id)}`}
      aria-current={selected ? 'true' : undefined}
      className={`block rounded-lg bg-white text-zinc-900 no-underline hover:text-zinc-900 ${
        selected
          ? 'border-2 border-zinc-900 px-[15px] py-[13px]'
          : 'border border-zinc-300 px-4 py-3.5 hover:border-zinc-500'
      }`}
    >
      <b>{approval.agent_id}</b> · {approval.tool}
      <br />
      <span className="text-[13px] text-zinc-600">
        {approval.policy_reason} · tier {approval.agent_tier}
        {approval.status === 'pending'
          ? left > 0
            ? ` · expires in ${formatCountdown(left)}`
            : ' · expiring…'
          : ` · ${approval.status}`}
      </span>
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Request detail + decision
// ---------------------------------------------------------------------------

interface ApprovalDetailProps {
  approval: Approval;
  onDecided: (updated: Approval) => void;
}

function ApprovalDetail({ approval, onDecided }: ApprovalDetailProps) {
  const now = useNow();
  const [note, setNote] = useState('');
  const [showLower, setShowLower] = useState(false);
  const [lowerAmount, setLowerAmount] = useState('');
  // The decided approval plus the amount actually approved (the lower
  // override when one was used), shown in the confirmation banner.
  const [banner, setBanner] = useState<{ approval: Approval; approvedAmount: number | null } | null>(null);

  const amount = getAmount(approval.arguments);
  const msLeft = msUntilExpiry(approval, now);
  const isPending = approval.status === 'pending';
  const timedOut = isPending && msLeft <= 0;

  // The approval limit comes from the agent's policy (limits.<tool>.approval_over_amount).
  const loadPolicy = useCallback((signal: AbortSignal) => getPolicy(approval.agent_id, signal), [approval.agent_id]);
  const policy = useApi(loadPolicy, { enabled: amount !== null });
  const limitValue = policy.data?.parsed.limits?.[approval.tool]?.approval_over_amount;
  const policyLimit = typeof limitValue === 'number' ? limitValue : null;

  const approve = useAction((overrideAmount?: number) =>
    approveApproval(approval.id, note.trim() || undefined, overrideAmount),
  );
  const deny = useAction(() => denyApproval(approval.id, note.trim() || undefined));
  const busy = approve.pending || deny.pending;
  const actionError = approve.error ?? deny.error;

  // Validate "approve a lower amount": whole rupees, positive, strictly
  // below the request. Whole rupees only, so what the approver typed is
  // exactly what is sent and shown (no hidden paise or rounding).
  const parsedLower = Number(lowerAmount);
  const lowerError =
    lowerAmount === ''
      ? null
      : !Number.isInteger(parsedLower) || parsedLower <= 0
        ? 'Enter a whole number of rupees greater than 0.'
        : amount !== null && parsedLower >= amount
          ? `Must be lower than ${formatInr(amount)}.`
          : null;

  const decide = async (kind: 'approve' | 'approve-lower' | 'deny') => {
    const override = kind === 'approve-lower' ? parsedLower : undefined;
    const result = kind === 'deny' ? await deny.run() : await approve.run(override);
    if (result) {
      setBanner({ approval: result, approvedAmount: override ?? amount });
      onDecided(result);
    }
  };

  const statusBadge = isPending ? (
    <DecisionBadge decision="pending" suffix={timedOut ? 'EXPIRING' : `${formatCountdown(msLeft)} LEFT`} />
  ) : (
    <DecisionBadge decision={approval.status} />
  );

  return (
    <section
      aria-label="Request details"
      className="flex flex-col gap-4 rounded-lg border border-zinc-300 bg-white p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{describeRequest(approval)}</h2>
        {statusBadge}
      </div>

      {banner && <DecisionBanner approval={banner.approval} approvedAmount={banner.approvedAmount} />}

      {amount !== null ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Tile label="Amount" value={formatInr(amount)} />
          <Tile
            label="Policy limit"
            value={policy.loading ? '…' : policyLimit !== null ? formatInr(policyLimit) : NO_VALUE}
          />
          <Tile label="Risk tier" value={approval.agent_tier} />
        </div>
      ) : (
        <div>
          <h3 className="mb-1.5 text-sm font-semibold">Arguments</h3>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-zinc-100 px-3 py-2.5 font-mono text-xs leading-[18px]">
            {JSON.stringify(approval.arguments, null, 2)}
          </pre>
          <p className="mt-1.5 text-[13px] text-zinc-600">Risk tier {approval.agent_tier}</p>
        </div>
      )}

      <p className="text-[13px] text-zinc-600">
        <b className="text-zinc-900">Why it paused:</b> {approval.policy_reason} · requested{' '}
        {formatTime(approval.created_at)} · session{' '}
        <Link to={`/sessions/${encodeURIComponent(approval.session_id)}`} className="font-mono">
          {approval.session_id}
        </Link>
      </p>

      <div>
        <h3 className="mb-1.5 text-sm font-semibold">The agent&apos;s reason</h3>
        <p className="rounded-md bg-zinc-100 px-3 py-2.5 text-[13px]">
          {approval.agent_reason ? `“${approval.agent_reason}”` : 'The agent did not give a reason.'}
        </p>
      </div>

      <div>
        <h3 className="mb-1.5 text-sm font-semibold">What AgentShield checked</h3>
        {approval.checks.length === 0 ? (
          <p className="text-[13px] text-zinc-600">No automatic checks recorded.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-[13px]">
            {approval.checks.map((check, i) => (
              <li key={i}>
                <b aria-hidden="true">{check.ok ? '✓' : '✗'}</b>
                <span className="sr-only">{check.ok ? 'Passed:' : 'Failed:'}</span> {check.text}
              </li>
            ))}
          </ul>
        )}
      </div>

      {isPending && !banner ? (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="approval-note" className="text-[13px] font-semibold">
              Note for the audit log (optional)
            </label>
            <textarea
              id="approval-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="resize-y rounded-md border border-zinc-400 px-3 py-2.5"
              placeholder="e.g. Checked with finance, duplicate charge confirmed."
            />
          </div>

          {showLower && amount !== null && (
            <div className="flex flex-wrap items-end gap-2.5">
              <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
                Lower amount (₹)
                <input
                  type="number"
                  inputMode="decimal"
                  min={1}
                  step={1}
                  max={Math.ceil(amount) - 1}
                  value={lowerAmount}
                  onChange={(e) => setLowerAmount(e.target.value)}
                  aria-invalid={lowerError !== null}
                  aria-describedby="lower-amount-hint"
                  className="min-h-touch w-44 rounded-md border border-zinc-400 px-3 font-normal"
                />
              </label>
              <Button
                variant="primary"
                loading={approve.pending}
                disabled={busy || timedOut || lowerAmount === '' || lowerError !== null}
                onClick={() => void decide('approve-lower')}
              >
                Approve {lowerAmount && !lowerError ? formatInr(parsedLower) : 'lower amount'}
              </Button>
              <p id="lower-amount-hint" className="w-full text-[13px] text-zinc-600">
                {lowerError ?? `Requested ${formatInr(amount)}. Only a lower amount can be approved.`}
              </p>
            </div>
          )}

          {actionError && (
            <ErrorState
              error={actionError}
              title={actionError.status === 409 ? 'Already decided' : 'Decision failed'}
              compact
            />
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="primary"
              loading={approve.pending && !showLower}
              disabled={busy || timedOut}
              onClick={() => void decide('approve')}
            >
              Approve
            </Button>
            {amount !== null && !showLower && (
              <Button disabled={busy || timedOut} onClick={() => setShowLower(true)}>
                Approve a lower amount
              </Button>
            )}
            <Button
              variant="strong"
              loading={deny.pending}
              disabled={busy || timedOut}
              onClick={() => void decide('deny')}
            >
              Deny
            </Button>
            <Link to={`/sessions/${encodeURIComponent(approval.session_id)}`} className="ml-auto text-[13px]">
              Replay this session →
            </Link>
          </div>
          {timedOut && (
            <p className="text-[13px] text-zinc-600">
              This request has passed its expiry time; the agent was told no. It will show as expired on the next
              refresh.
            </p>
          )}
        </>
      ) : (
        !banner && <DecidedSummary approval={approval} />
      )}
    </section>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-zinc-100 p-3">
      <p className="text-xs text-zinc-600">{label}</p>
      <p className="mt-0.5 text-xl font-bold">{value}</p>
    </div>
  );
}

/**
 * Confirmation shown right after this operator decided. `approvedAmount` is
 * the amount the operator approved (the override for "approve a lower
 * amount"), not the amount the agent originally asked for.
 */
function DecisionBanner({ approval, approvedAmount }: { approval: Approval; approvedAmount: number | null }) {
  const approved = approval.status === 'approved';
  const amount = approvedAmount;
  return (
    <p role="status" className="rounded-md border-2 border-zinc-900 px-3.5 py-3 font-semibold">
      {approved
        ? `Approved${amount !== null ? ` · ${formatInr(amount)}` : ''} · the tool call ran`
        : 'Denied · the agent was told no'}{' '}
      · written to the audit log ·{' '}
      <Link to={`/sessions/${encodeURIComponent(approval.session_id)}`}>view in session replay</Link>
    </p>
  );
}

/** Who decided and when, for requests that are no longer pending. */
function DecidedSummary({ approval }: { approval: Approval }) {
  return (
    <div className="flex flex-col gap-2 text-[13px]">
      <p>
        {approval.status === 'expired' ? (
          <>No one decided before {formatTime(approval.expires_at)}; the request expired and the agent was told no.</>
        ) : (
          <>
            <b className="capitalize">{approval.status}</b> by {approval.decided_by ?? 'unknown'} at{' '}
            {formatTime(approval.decided_at)}
          </>
        )}
      </p>
      {approval.note && <p className="rounded-md bg-zinc-100 px-3 py-2">Note: {approval.note}</p>}
      {approval.result !== null && (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-zinc-100 px-3 py-2 font-mono text-xs">
          {typeof approval.result === 'string' ? approval.result : JSON.stringify(approval.result, null, 2)}
        </pre>
      )}
      <Link to={`/sessions/${encodeURIComponent(approval.session_id)}`}>Replay this session →</Link>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recent decisions
// ---------------------------------------------------------------------------

function RecentDecisions({ approvals }: { approvals: Approval[] }) {
  const recent = approvals
    .filter((a) => a.status !== 'pending')
    .sort((a, b) => (b.decided_at ?? b.expires_at).localeCompare(a.decided_at ?? a.expires_at))
    .slice(0, RECENT_LIMIT);

  return (
    <Card title="Recent decisions">
      {recent.length === 0 ? (
        <EmptyState title="No decisions yet" />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[600px]">
            <thead>
              <tr>
                <th scope="col" className="w-[14%]">
                  Time
                </th>
                <th scope="col" className="w-[18%]">
                  Agent
                </th>
                <th scope="col" className="w-[32%]">
                  Action
                </th>
                <th scope="col" className="w-[20%]">
                  Decided by
                </th>
                <th scope="col" className="w-[16%]">
                  Decision
                </th>
              </tr>
            </thead>
            <tbody>
              {recent.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Link to={`/sessions/${encodeURIComponent(a.session_id)}`}>
                      {formatShortTime(a.decided_at ?? a.expires_at)}
                    </Link>
                  </td>
                  <td>{a.agent_id}</td>
                  <td>
                    <Link to={`/approvals/${encodeURIComponent(a.id)}`} className="text-zinc-900 hover:text-blue-700">
                      {describeAction(a)}
                    </Link>
                  </td>
                  <td>{a.status === 'expired' ? 'no one in time' : (a.decided_by ?? NO_VALUE)}</td>
                  <td>
                    {a.status === 'expired' ? (
                      <Badge variant="dashed">Expired</Badge>
                    ) : (
                      <DecisionBadge decision={a.status} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
