/**
 * WaitingForApprovalCard: the first pending approval requests with a live
 * expiry countdown; each opens the request on the Approvals screen.
 */
import { Link } from 'react-router-dom';
import type { ApiError } from '../../api/client';
import type { Approval } from '../../api/types';
import { useNow } from '../../hooks/useNow';
import { describeAction, msUntilExpiry } from '../../lib/approval';
import { formatCountdown } from '../../lib/format';
import Card from '../Card';
import EmptyState from '../EmptyState';
import ErrorState from '../ErrorState';
import Spinner from '../Spinner';

const MAX_ITEMS = 5;

interface WaitingForApprovalCardProps {
  approvals: Approval[] | null;
  loading: boolean;
  error: ApiError | null;
}

export default function WaitingForApprovalCard({ approvals, loading, error }: WaitingForApprovalCardProps) {
  // One clock for the whole list (not one interval per row).
  const now = useNow();
  const items = (approvals ?? []).slice(0, MAX_ITEMS);

  return (
    <Card title="Waiting for approval" className="flex-1 basis-[340px]">
      {loading ? (
        <Spinner />
      ) : error && !approvals ? (
        <ErrorState error={error} title="Could not load approvals" compact />
      ) : items.length === 0 ? (
        <EmptyState title="Nothing waiting" message="High-risk actions pause here until a person decides." />
      ) : (
        <ul className="flex flex-col gap-2.5 text-[13px]">
          {items.map((approval) => (
            <li key={approval.id}>
              <Link
                to={`/approvals/${encodeURIComponent(approval.id)}`}
                className="flex items-center justify-between gap-3 rounded-md border border-dashed border-zinc-400 px-3 py-2.5 text-zinc-900 no-underline hover:border-zinc-900 hover:text-zinc-900"
              >
                <span>
                  <b>{approval.agent_id}</b> · {describeAction(approval)}
                </span>
                <span className="shrink-0 text-zinc-600">
                  expires in {formatCountdown(msUntilExpiry(approval, now))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link to="/approvals" className="mt-3 inline-block text-[13px]">
        Open approvals queue →
      </Link>
    </Card>
  );
}
