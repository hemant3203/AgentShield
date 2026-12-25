/**
 * RequestListItem: one request in the Approvals list (agent, tool, why it
 * paused, tier and expiry countdown). Links to /approvals/:id; the selected
 * one gets a 2px dark border.
 */
import { Link } from 'react-router-dom';
import type { Approval } from '../../api/types';
import { msUntilExpiry } from '../../lib/approval';
import { formatCountdown } from '../../lib/format';

interface RequestListItemProps {
  approval: Approval;
  selected: boolean;
  /** Current time from the page's single clock (one interval for the whole list). */
  now: number;
}

export default function RequestListItem({ approval, selected, now }: RequestListItemProps) {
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
