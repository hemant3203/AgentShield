/**
 * ApprovalDetail: one approval request and the decision controls.
 *
 * Shows "<agent> wants to <verb>", a PENDING · mm:ss LEFT badge, the
 * Amount / Policy limit / Risk tier tiles when the call has a numeric amount
 * (otherwise the raw arguments), why it paused, the agent's reason and what
 * AgentShield checked. Pending requests get a note field and
 * Approve / Approve a lower amount / Deny; decided ones show who decided.
 *
 * The parent keys this component by approval id, so the form resets when
 * another request is selected.
 */
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { getPolicy } from '../../api/agents';
import { approveApproval, denyApproval } from '../../api/approvals';
import type { Approval } from '../../api/types';
import { useAction } from '../../hooks/useAction';
import { useApi } from '../../hooks/useApi';
import { describeRequest, getAmount, msUntilExpiry } from '../../lib/approval';
import { NO_VALUE, formatCountdown, formatInr, formatTime } from '../../lib/format';
import Button from '../Button';
import DecisionBadge from '../DecisionBadge';
import ErrorState from '../ErrorState';
import JsonBlock from '../JsonBlock';

interface ApprovalDetailProps {
  approval: Approval;
  onDecided: (updated: Approval) => void;
  /** Current time from the page's single clock (drives the countdown). */
  now: number;
}

export default function ApprovalDetail({ approval, onDecided, now }: ApprovalDetailProps) {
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
          <JsonBlock value={approval.arguments} maxHeightClass="max-h-56" />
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
      {approval.result !== null && <JsonBlock value={approval.result} maxHeightClass="max-h-48" />}
      <Link to={`/sessions/${encodeURIComponent(approval.session_id)}`}>Replay this session →</Link>
    </div>
  );
}
