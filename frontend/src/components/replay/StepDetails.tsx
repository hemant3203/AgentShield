/**
 * StepDetails: right-hand column of the session replay for the selected step.
 *
 * - "Step N · why it was blocked/allowed/...": the 8 pipeline steps (✓ ✗ –)
 * - "Rule that fired": the reasons, deciding layer, OWASP category, latency
 * - "Arguments": what the agent asked the tool to do
 * - "Audit entry #id": prev/hash links of the hash chain and the result of
 *   the on-demand chain verification
 */
import { Link } from 'react-router-dom';
import type { AuditEvent, AuditVerifyResult, Decision } from '../../api/types';
import { formatMs, formatNumber, formatRelative, shortHash } from '../../lib/format';
import { layerLabel } from '../../lib/labels';
import Card from '../Card';
import JsonBlock from '../JsonBlock';
import StepList from '../StepList';

/** Wording for the header, "Step 4 · why it was blocked". */
const WHY: Record<Decision, string> = {
  allowed: 'why it was allowed',
  blocked: 'why it was blocked',
  flagged: 'why its result was flagged',
  pending: 'why it needs approval',
  approved: 'approved by a person',
  denied: 'denied by a person',
  expired: 'approval expired',
  admin: 'admin action',
};

interface StepDetailsProps {
  event: AuditEvent;
  /** Position in the timeline (0-based). */
  index: number;
  verifyResult: AuditVerifyResult | undefined;
  verifyError: string | null;
  /** Current time from the page's clock, for "checked 2 min ago". */
  now: number;
}

export default function StepDetails({ event, index, verifyResult, verifyError, now }: StepDetailsProps) {
  return (
    <>
      <Card title={`Step ${index + 1} · ${WHY[event.decision]}`}>
        <StepList steps={event.steps} />
      </Card>

      <Card title="Rule that fired">
        {event.reasons.length > 0 ? (
          <ul className="flex flex-col gap-1 whitespace-pre-wrap rounded-md bg-zinc-100 px-3 py-2.5 font-mono text-xs leading-[18px]">
            {event.reasons.map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-zinc-600">No rule fired for this call.</p>
        )}
        <p className="mt-2 text-[13px] text-zinc-600">
          Layer: {layerLabel(event.layer)}
          {event.owasp ? ` · OWASP ${event.owasp}` : ''} · gateway time {formatMs(event.latency_ms)}
        </p>
        {event.agent_id && (
          <Link to={`/agents?agent=${encodeURIComponent(event.agent_id)}`} className="mt-2.5 inline-block text-[13px]">
            Edit {event.agent_id} policy →
          </Link>
        )}
      </Card>

      <Card title="Arguments">
        <JsonBlock value={event.arguments} />
      </Card>

      <Card title={`Audit entry #${event.id}`}>
        <dl className="flex flex-col gap-1.5 break-all font-mono text-xs">
          <div title={event.prev_hash}>
            <dt className="inline text-zinc-600">prev</dt> <dd className="inline">{shortHash(event.prev_hash)}</dd>
          </div>
          <div title={event.hash}>
            <dt className="inline text-zinc-600">hash</dt> <dd className="inline">{shortHash(event.hash)}</dd>
          </div>
        </dl>
        <VerifyResult result={verifyResult} error={verifyError} now={now} />
      </Card>
    </>
  );
}

interface VerifyResultProps {
  result: AuditVerifyResult | undefined;
  error: string | null;
  now: number;
}

function VerifyResult({ result, error, now }: VerifyResultProps) {
  if (error) {
    return (
      <p role="alert" className="mt-2.5 rounded-md border border-zinc-900 px-2.5 py-2 text-[13px]">
        <b>Could not verify</b> · {error}
      </p>
    );
  }
  if (!result) {
    return (
      <p className="mt-2.5 text-[13px] text-zinc-600">
        Use “Verify audit chain” to re-check every hash from the first entry to the last.
      </p>
    );
  }
  if (result.valid) {
    return (
      <p role="status" className="mt-2.5 rounded-md border border-zinc-900 px-2.5 py-2 text-[13px]">
        <b>Chain verified</b> · {formatNumber(result.entries)} entries · checked {formatRelative(result.checked_at, now)}
      </p>
    );
  }
  return (
    <p role="alert" className="mt-2.5 rounded-md border-2 border-zinc-900 bg-zinc-900 px-2.5 py-2 text-[13px] text-white">
      <b>Chain BROKEN</b>
      {result.first_bad_id !== null ? ` at entry #${result.first_bad_id}` : ''}
      {result.reason ? ` · ${result.reason}` : ''}
    </p>
  );
}
