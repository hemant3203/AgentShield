/**
 * Sidebar: main navigation plus a live status box.
 *
 * Polling:
 * - pending approvals count (badge on "Approvals") every 15s, so a new
 *   request is noticed quickly from any screen (and immediately after a
 *   decision, via lib/events.ts);
 * - gateway health and audit-chain verification every 30s. Verifying the
 *   chain re-hashes the whole log on the server, so we keep it infrequent.
 */
import { useCallback, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { listApprovals } from '../api/approvals';
import { getHealth } from '../api/overview';
import { verifyAuditChain } from '../api/sessions';
import { useApi } from '../hooks/useApi';
import { onApprovalsChanged } from '../lib/events';
import ShieldIcon from './ShieldIcon';

const APPROVALS_POLL_MS = 15_000;
const STATUS_POLL_MS = 30_000;

interface NavItem {
  to: string;
  label: string;
  /** Match only the exact path (needed for "/"). */
  end?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Overview', end: true },
  { to: '/sessions', label: 'Session replay' },
  { to: '/approvals', label: 'Approvals' },
  { to: '/agents', label: 'Agents & policies' },
  { to: '/redteam', label: 'Red-team & evals' },
  { to: '/architecture', label: 'Architecture' },
];

interface SidebarProps {
  /** Called after a link is clicked (closes the mobile menu). */
  onNavigate?: () => void;
}

export default function Sidebar({ onNavigate }: SidebarProps) {
  const loadPending = useCallback((signal: AbortSignal) => listApprovals('pending', signal), []);
  const pending = useApi(loadPending, { pollMs: APPROVALS_POLL_MS });
  const pendingCount = pending.data?.length ?? 0;
  const refreshPending = pending.refresh;

  // Update the badge as soon as someone approves or denies a request.
  useEffect(() => onApprovalsChanged(() => void refreshPending()), [refreshPending]);

  const health = useApi(getHealth, { pollMs: STATUS_POLL_MS });
  const audit = useApi(verifyAuditChain, { pollMs: STATUS_POLL_MS });

  return (
    <nav aria-label="Main" className="flex flex-col gap-1 px-4 py-6">
      <div className="hidden items-center gap-2.5 px-3 pb-5 lg:flex">
        <ShieldIcon />
        <span className="text-[17px] font-bold">AgentShield</span>
      </div>

      {NAV_ITEMS.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center justify-between rounded-md p-3 no-underline ${
              isActive
                ? 'bg-zinc-200 font-semibold text-zinc-900 hover:text-zinc-900'
                : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900'
            }`
          }
        >
          <span>{item.label}</span>
          {item.to === '/approvals' && pendingCount > 0 && (
            <span
              className="min-w-[22px] rounded-full bg-zinc-900 px-1.5 text-center text-xs text-white"
              aria-label={`${pendingCount} pending`}
            >
              {pendingCount}
            </span>
          )}
        </NavLink>
      ))}

      <div
        className="mt-6 rounded-lg border border-dashed border-zinc-400 p-3 text-[13px] text-zinc-600"
        aria-live="polite"
      >
        Gateway:{' '}
        <b className="text-zinc-900">
          {health.error ? 'unreachable' : (health.data?.status ?? 'checking…')}
        </b>
        <br />
        Audit chain: <b className="text-zinc-900">{auditLabel(audit.data?.valid, audit.data?.first_bad_id, !!audit.error)}</b>
        <br />
        Mode: <b className="text-zinc-900">{health.data?.mode ?? '–'}</b>
      </div>
    </nav>
  );
}

function auditLabel(valid: boolean | undefined, firstBadId: number | null | undefined, failed: boolean): string {
  if (failed) return 'unknown';
  if (valid === undefined) return 'checking…';
  if (valid) return 'verified';
  return firstBadId !== null && firstBadId !== undefined ? `BROKEN at #${firstBadId}` : 'BROKEN';
}
