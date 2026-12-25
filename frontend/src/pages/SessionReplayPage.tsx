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
 * The timeline cards and the details column live in src/components/replay/.
 *
 * The selected step lives in the URL (?event=<audit id>) so links from the
 * Overview's live events open the right step and can be shared.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { getSession, verifyAuditChain } from '../api/sessions';
import type { SessionDetail } from '../api/types';
import Button from '../components/Button';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import StepDetails from '../components/replay/StepDetails';
import TimelineCard from '../components/replay/TimelineCard';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { useNow } from '../hooks/useNow';
import { downloadJson } from '../lib/download';
import { formatTime } from '../lib/format';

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
              now={now}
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
