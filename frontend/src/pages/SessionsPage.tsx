/**
 * Sessions screen (/sessions): the most recent agent sessions with how many
 * of their calls were blocked, flagged or held for approval. Each row opens
 * the step-by-step replay. Refreshes every 10s.
 */
import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { listSessions } from '../api/sessions';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import { useApi } from '../hooks/useApi';
import { formatDateTime, formatNumber } from '../lib/format';

const SESSIONS_LIMIT = 50;
const POLL_MS = 10_000;

export default function SessionsPage() {
  const load = useCallback((signal: AbortSignal) => listSessions(SESSIONS_LIMIT, signal), []);
  const { data, error, loading, reload } = useApi(load, { pollMs: POLL_MS });

  return (
    <>
      <PageHeader
        title="Session replay"
        eyebrow={
          <>
            <Link to="/">Overview</Link> / Sessions
          </>
        }
        description="Every tool call an agent made in one task, in order, with why each one was allowed or stopped."
      />

      <Card title="Recent sessions">
        {loading ? (
          <Spinner label="Loading sessions…" showLabel />
        ) : error && !data ? (
          <ErrorState error={error} title="Could not load sessions" onRetry={reload} />
        ) : !data || data.length === 0 ? (
          <EmptyState
            title="No sessions yet"
            message="A session appears as soon as an agent makes its first tool call through the gateway."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[640px]">
              <thead>
                <tr>
                  <th scope="col">Session</th>
                  <th scope="col">Agent</th>
                  <th scope="col">Started</th>
                  <th scope="col" className="text-right">Calls</th>
                  <th scope="col" className="text-right">Blocked</th>
                  <th scope="col" className="text-right">Flagged</th>
                  <th scope="col" className="text-right">Pending</th>
                </tr>
              </thead>
              <tbody>
                {data.map((session) => (
                  <tr key={session.session_id}>
                    <th scope="row" className="text-left font-normal">
                      <Link to={`/sessions/${encodeURIComponent(session.session_id)}`} className="font-mono">
                        {session.session_id}
                      </Link>
                    </th>
                    <td>{session.agent_id}</td>
                    <td>{formatDateTime(session.started_at)}</td>
                    <td className="text-right">{formatNumber(session.calls)}</td>
                    <td className={`text-right ${session.blocked > 0 ? 'font-bold' : ''}`}>{session.blocked}</td>
                    <td className={`text-right ${session.flagged > 0 ? 'font-bold' : ''}`}>{session.flagged}</td>
                    <td className="text-right">{session.pending}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
