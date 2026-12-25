/**
 * LiveEventsCard: the newest audit events, refreshed every 3 seconds
 * through useLiveEvents (which only asks for events newer than the last
 * one it has). Each time links to the session replay, opened on that step.
 */
import { Link } from 'react-router-dom';
import { useLiveEvents } from '../../hooks/useLiveEvents';
import { describeEvent } from '../../lib/auditEvent';
import { NO_VALUE, formatScore, formatTime } from '../../lib/format';
import Card from '../Card';
import DecisionBadge from '../DecisionBadge';
import EmptyState from '../EmptyState';
import ErrorState from '../ErrorState';
import Spinner from '../Spinner';

const EVENTS_LIMIT = 20;
const POLL_MS = 3000;

export default function LiveEventsCard() {
  const { events, loading, error } = useLiveEvents(EVENTS_LIMIT, POLL_MS);

  const status = !error
    ? 'Streaming'
    : error.status === 0
      ? 'Paused · API unreachable'
      : `Paused · API error (${error.status})`;

  return (
    <Card
      title="Live events"
      className="flex-1 grow-[999] basis-[560px]"
      actions={
        <>
          <span className="flex items-center gap-1.5 text-zinc-600">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${error ? 'border border-zinc-900' : 'animate-pulse bg-zinc-900'}`}
            />
            {status}
          </span>
          <Link to="/sessions">Open session replay →</Link>
        </>
      }
    >
      {loading && events.length === 0 ? (
        <Spinner label="Loading events…" showLabel />
      ) : error && events.length === 0 ? (
        <ErrorState error={error} title="Could not load events" />
      ) : events.length === 0 ? (
        <EmptyState
          title="No tool calls yet"
          message="Run the demo agent or the red-team suite; events appear here within 3 seconds."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[600px]">
            <thead>
              <tr>
                <th scope="col" className="w-[11%]">Time</th>
                <th scope="col" className="w-[16%]">Agent</th>
                <th scope="col" className="w-[17%]">Tool</th>
                <th scope="col" className="w-[13%]">Decision</th>
                <th scope="col" className="w-[33%]">Reason</th>
                <th scope="col" className="w-[10%] text-right">Injection</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id}>
                  <td>
                    {event.session_id ? (
                      <Link
                        to={`/sessions/${encodeURIComponent(event.session_id)}?event=${event.id}`}
                        aria-label={`Replay session ${event.session_id} at ${formatTime(event.timestamp)}`}
                      >
                        {formatTime(event.timestamp)}
                      </Link>
                    ) : (
                      formatTime(event.timestamp)
                    )}
                  </td>
                  <td>{event.agent_id ?? NO_VALUE}</td>
                  <td className="font-mono">{event.tool}</td>
                  <td>
                    <DecisionBadge decision={event.decision} />
                  </td>
                  <td>{describeEvent(event)}</td>
                  <td
                    className={`text-right ${
                      event.injection_score === null
                        ? 'text-zinc-600'
                        : event.injection_score >= 0.5
                          ? 'font-semibold'
                          : ''
                    }`}
                  >
                    {formatScore(event.injection_score)}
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
