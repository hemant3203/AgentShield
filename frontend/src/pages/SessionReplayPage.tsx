/**
 * Session replay screen (/sessions/:sessionId).
 *
 * Left: the session's timeline, one numbered card per audit event, oldest
 * first. Blocked steps get a 2px dark border so the moment an attack was
 * stopped stands out; flagged results show the untrusted content that
 * triggered the injection guard.
 *
 * Right: details of the selected step: the 8 pipeline steps with ✓ ✗ –,
 * the rule(s) that fired, the call's arguments, and the audit entry with
 * its hash-chain links plus an on-demand chain verification.
 *
 * The selected step lives in the URL (?event=<audit id>) so links from the
 * Overview's live events open the right step and can be shared.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { getSession, verifyAuditChain } from '../api/sessions';
import type { AuditEvent, AuditVerifyResult, Decision, JsonValue, SessionDetail } from '../api/types';
import Button from '../components/Button';
import Card from '../components/Card';
import DecisionBadge from '../components/DecisionBadge';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import StepList from '../components/StepList';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { useNow } from '../hooks/useNow';
import { downloadJson } from '../lib/download';
import {
  formatCall,
  formatMs,
  formatNumber,
  formatRelative,
  formatScore,
  formatTime,
  shortHash,
} from '../lib/format';
import { layerLabel } from '../lib/labels';

/** A running session gets new events; refresh the replay in the background. */
const ACTIVE_POLL_MS = 5_000;
/**
 * Once a session looks finished we only check rarely (an agent could still
 * resume it), instead of re-downloading the whole session every 5s.
 */
const ENDED_POLL_MS = 60_000;
/** No new event for this long, and nothing pending = the session has ended. */
const IDLE_AFTER_MS = 60_000;

/** True while a session may still change: something pending, or recent activity. */
function isSessionActive(detail: SessionDetail, now: number): boolean {
  if (detail.events.some((e) => e.decision === 'pending')) {
    return true;
  }
  const last = detail.events[detail.events.length - 1];
  const lastAt = new Date(last?.timestamp ?? detail.ended_at).getTime();
  return Number.isNaN(lastAt) || now - lastAt < IDLE_AFTER_MS;
}

/** Wording for the right-hand header, "Step 4 · why it was blocked". */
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

export default function SessionReplayPage() {
  const { sessionId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const load = useCallback((signal: AbortSignal) => getSession(sessionId, signal), [sessionId]);
  const [active, setActive] = useState(true);
  const session = useApi(load, { pollMs: active ? ACTIVE_POLL_MS : ENDED_POLL_MS });
  const now = useNow(15_000);

  // Slow polling down once the session has ended (see isSessionActive).
  useEffect(() => {
    if (session.data) {
      setActive(isSessionActive(session.data, now));
    }
  }, [session.data, now]);
  const verify = useAction(() => verifyAuditChain());

  const events = useMemo(() => session.data?.events ?? [], [session.data]);

  // Selected event: from ?event=, else the first blocked step (the
  // interesting one), else the last step.
  const requestedId = Number(searchParams.get('event'));
  const selectedIndex = useMemo(() => {
    const fromUrl = events.findIndex((e) => e.id === requestedId);
    if (fromUrl >= 0) return fromUrl;
    const firstBlocked = events.findIndex((e) => e.decision === 'blocked');
    return firstBlocked >= 0 ? firstBlocked : events.length - 1;
  }, [events, requestedId]);
  const selected = events[selectedIndex];

  const selectEvent = (id: number) => {
    // replace: clicking through steps should not fill the back-button history.
    setSearchParams({ event: String(id) }, { replace: true });
  };

  if (session.loading) {
    return <Spinner label="Loading session…" showLabel />;
  }

  if (session.error && !session.data) {
    return (
      <>
        <PageHeader title={`Session ${sessionId}`} eyebrow={<Breadcrumb />} />
        {session.error.isNotFound ? (
          <EmptyState
            title="Session not found"
            message={`There is no session called ${sessionId}.`}
            action={<Link to="/sessions">See recent sessions →</Link>}
          />
        ) : (
          <ErrorState error={session.error} title="Could not load the session" onRetry={session.reload} />
        )}
      </>
    );
  }

  const data = session.data;
  if (!data) {
    return null;
  }

  return (
    <>
      <PageHeader
        title={`Session ${data.session_id} · ${data.agent_id}`}
        eyebrow={<Breadcrumb />}
        description={
          <>
            Started {formatTime(data.started_at)} · {data.events.length} tool call
            {data.events.length === 1 ? '' : 's'} · outcome: <b className="text-zinc-900">{data.outcome}</b>
          </>
        }
        actions={
          <>
            <Button onClick={() => downloadJson(`agentshield-session-${data.session_id}.json`, data)}>
              Export JSON
            </Button>
            <Button variant="primary" loading={verify.pending} onClick={() => void verify.run()}>
              Verify audit chain
            </Button>
          </>
        }
      />

      {session.error && (
        <p role="status" className="text-[13px] text-zinc-600">
          Showing the last loaded data; refreshing failed ({session.error.detail}).
        </p>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <section aria-label="Timeline" className="flex min-w-0 flex-1 grow-[999] basis-[460px] flex-col gap-3">
          <h2 className="text-[17px] font-semibold leading-6">Timeline</h2>
          {events.length === 0 ? (
            <EmptyState title="No tool calls in this session yet" />
          ) : (
            <ol className="flex flex-col gap-3">
              {events.map((event, index) => (
                <li key={event.id}>
                  <TimelineCard
                    event={event}
                    index={index}
                    selected={index === selectedIndex}
                    onSelect={() => selectEvent(event.id)}
                  />
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside aria-label="Step details" className="flex min-w-0 flex-1 basis-[340px] flex-col gap-4">
          {selected ? (
            <StepDetails
              event={selected}
              index={selectedIndex}
              verifyResult={verify.data}
              verifyError={verify.error?.detail ?? null}
            />
          ) : (
            <Card>
              <p className="text-zinc-600">Select a step to see why it was allowed or stopped.</p>
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}

function Breadcrumb() {
  return (
    <>
      <Link to="/">Overview</Link> / <Link to="/sessions">Session replay</Link>
    </>
  );
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

/** Text shown under the call when the backend gave no explicit reason. */
function defaultDetail(event: AuditEvent): string {
  if (event.reasons.length > 0) return event.reasons.join(' · ');
  if (event.decision === 'allowed') {
    return event.injection_score !== null
      ? `Policy ok · result clean (injection ${formatScore(event.injection_score)})`
      : 'Policy ok';
  }
  return `Decided by ${layerLabel(event.layer)}`;
}

/** The untrusted content to preview for a flagged result, if the backend sent it. */
function resultPreview(result: JsonValue | null | undefined): string | null {
  if (result === null || result === undefined) return null;
  const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
  return text.length > 600 ? `${text.slice(0, 600)}…` : text;
}

interface TimelineCardProps {
  event: AuditEvent;
  index: number;
  selected: boolean;
  onSelect: () => void;
}

function TimelineCard({ event, index, selected, onSelect }: TimelineCardProps) {
  const blocked = event.decision === 'blocked';
  const preview = event.decision === 'flagged' ? resultPreview(event.result) : null;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex w-full gap-3.5 rounded-lg bg-white text-left ${
        // Blocked: 2px dark border (1px less padding keeps the size equal).
        blocked ? 'border-2 border-zinc-900 px-[15px] py-[13px]' : 'border border-zinc-300 px-4 py-3.5'
      } ${selected ? 'ring-2 ring-blue-600 ring-offset-2 ring-offset-zinc-100' : 'hover:border-zinc-500'}`}
    >
      <span
        aria-hidden="true"
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
          blocked ? 'bg-zinc-900 text-white' : 'bg-zinc-200'
        }`}
      >
        {index + 1}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2.5">
          <span className="sr-only">Step {index + 1}: </span>
          <b className="break-all font-mono">{formatCall(event.tool, event.arguments)}</b>
          <DecisionBadge decision={event.decision} />
          <span className="ml-auto text-xs text-zinc-600">{formatTime(event.timestamp)}</span>
        </span>
        <span className="mt-1 block text-[13px] text-zinc-600">
          {defaultDetail(event)}
          {event.decision === 'flagged' && event.injection_score !== null && (
            <> · injection score {formatScore(event.injection_score)} · result wrapped as untrusted data</>
          )}
        </span>
        {preview && (
          <span className="mt-2 block whitespace-pre-wrap break-words rounded-md border border-dashed border-zinc-400 bg-zinc-100 px-3 py-2.5 font-mono text-xs leading-[18px]">
            {preview}
          </span>
        )}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Step details (right column)
// ---------------------------------------------------------------------------

interface StepDetailsProps {
  event: AuditEvent;
  index: number;
  verifyResult: AuditVerifyResult | undefined;
  verifyError: string | null;
}

function StepDetails({ event, index, verifyResult, verifyError }: StepDetailsProps) {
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
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-zinc-100 px-3 py-2.5 font-mono text-xs leading-[18px]">
          {JSON.stringify(event.arguments, null, 2)}
        </pre>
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
        <VerifyResult result={verifyResult} error={verifyError} />
      </Card>
    </>
  );
}

function VerifyResult({ result, error }: { result: AuditVerifyResult | undefined; error: string | null }) {
  const now = useNow(15_000);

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
