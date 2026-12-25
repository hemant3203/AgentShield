/**
 * RecentDecisions: the last approved / denied / expired requests, newest
 * first, with who decided (or "no one in time" for expired ones).
 */
import { Link } from 'react-router-dom';
import type { Approval } from '../../api/types';
import { describeAction } from '../../lib/approval';
import { NO_VALUE, formatShortTime } from '../../lib/format';
import Card from '../Card';
import DecisionBadge from '../DecisionBadge';
import EmptyState from '../EmptyState';

const RECENT_LIMIT = 10;

export default function RecentDecisions({ approvals }: { approvals: Approval[] }) {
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
                    <DecisionBadge decision={a.status} />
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
