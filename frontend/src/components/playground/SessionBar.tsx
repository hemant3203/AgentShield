/**
 * SessionBar: the current Playground session and a "New session" button.
 *
 * Calls in one session share history, and three layers decide from that
 * history: taint (a poisoned read makes later outbound calls suspicious),
 * the circuit breaker (repeated violations freeze the agent) and approvals.
 * That is why chaining calls matters, and why a clean slate is one click.
 *
 * The session id is assigned by the backend on the first call (it starts
 * with "pg-"), so before that the bar says the session starts with the
 * first call.
 */
import type { ApiError } from '../../api/client';
import Button from '../Button';
import ErrorState from '../ErrorState';

interface SessionBarProps {
  sessionId: string | null;
  /** Calls made in this session so far. */
  calls: number;
  onNewSession: () => void;
  /** The sandbox copy of the session is being forgotten. */
  resetting: boolean;
  disabled?: boolean;
  /** The reset request failed (the new session still starts). */
  error: ApiError | null;
}

export default function SessionBar({ sessionId, calls, onNewSession, resetting, disabled = false, error }: SessionBarProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-[13px]">
          <span className="text-zinc-600">Session </span>
          {sessionId ? (
            <b className="break-all font-mono">{sessionId}</b>
          ) : (
            <span className="text-zinc-600">starts with your first call</span>
          )}
          {calls > 0 && (
            <span className="text-zinc-600">
              {' '}
              · {calls} {calls === 1 ? 'call' : 'calls'}
            </span>
          )}
        </p>
        <Button size="sm" loading={resetting} disabled={disabled || (sessionId === null && calls === 0)} onClick={onNewSession}>
          New session
        </Button>
      </div>
      <p className="text-[12px] text-zinc-600">
        Calls in one session share their history, like a real agent working on one task: reading a poisoned email
        makes later outbound calls suspicious (taint), repeated violations can freeze the agent (circuit breaker),
        and held calls wait in approvals. Start a new session for a clean slate.
      </p>
      {error && <ErrorState error={error} title="Could not clear the old sandbox session" compact />}
    </div>
  );
}
