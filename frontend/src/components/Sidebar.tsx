/**
 * Sidebar: main navigation, a live status box and the theme toggle.
 *
 * Polling:
 * - pending approvals count (badge on "Approvals") through
 *   usePendingApprovals: every 15s, and immediately after a decision;
 * - gateway health and audit-chain verification every 30s. Verifying the
 *   chain re-hashes the whole log on the server, so we keep it infrequent.
 */
import { NavLink } from 'react-router-dom';
import { getHealth } from '../api/overview';
import { verifyAuditChain } from '../api/sessions';
import { useApi } from '../hooks/useApi';
import { usePendingApprovals } from '../hooks/usePendingApprovals';
import ShieldIcon from './ShieldIcon';
import ThemeToggle from './ThemeToggle';

const STATUS_POLL_MS = 30_000;

interface NavItem {
  to: string;
  label: string;
  /** Match only the exact path (needed for "/"). */
  end?: boolean;
  /** Small muted hint after the label (e.g. "dev" for dev-only screens). */
  hint?: string;
}

const NAV_ITEMS: NavItem[] = [
  // First, so a presenter finds it immediately; it only works on a dev/test backend.
  { to: '/demo', label: 'Live demo', hint: 'dev' },
  { to: '/playground', label: 'Playground', hint: 'dev' },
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
  // Shared with the Overview so the badge and the KPI always agree; it also
  // refreshes immediately after a decision (see usePendingApprovals).
  const pending = usePendingApprovals();
  const pendingCount = pending.data?.length ?? 0;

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
          <span>
            {item.label}
            {item.hint && <span className="ml-1.5 text-[11px] font-normal text-zinc-500">{item.hint}</span>}
          </span>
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

      {/* Light / Dark / System; defaults to System and is remembered. */}
      <div className="mt-4">
        <ThemeToggle />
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
