/**
 * Overview screen: the first thing an operator sees.
 *
 * Sections (top to bottom, as in the wireframe):
 * - KPI tiles for the selected window (24h / 7d / 30d)
 * - Live events table (polled every 3s; a time links to that session's replay)
 * - Blocked by layer, Lethal-trifecta exposure
 * - Waiting for approval, Attacks by OWASP LLM category
 * plus the emergency "Freeze all agents" button.
 *
 * This file owns the data (stats, pending approvals, freeze-all); the cards
 * live in src/components/overview/. Every number comes from the API; while
 * loading we show "–", never sample data.
 */
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { freezeAllAgents } from '../api/agents';
import { getOverviewStats } from '../api/overview';
import Button from '../components/Button';
import ConfirmDialog from '../components/ConfirmDialog';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import SegmentedControl from '../components/SegmentedControl';
import BlockedByLayerCard from '../components/overview/BlockedByLayerCard';
import KpiRow from '../components/overview/KpiRow';
import LiveEventsCard from '../components/overview/LiveEventsCard';
import OwaspCard from '../components/overview/OwaspCard';
import TrifectaCard from '../components/overview/TrifectaCard';
import WaitingForApprovalCard from '../components/overview/WaitingForApprovalCard';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { usePendingApprovals } from '../hooks/usePendingApprovals';

type RangeKey = '24h' | '7d' | '30d';

const RANGE_HOURS: Record<RangeKey, number> = { '24h': 24, '7d': 168, '30d': 720 };

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

const STATS_POLL_MS = 15_000;

export default function OverviewPage() {
  const [range, setRange] = useState<RangeKey>('24h');
  const hours = RANGE_HOURS[range];

  const loadStats = useCallback((signal: AbortSignal) => getOverviewStats(hours, signal), [hours]);
  const stats = useApi(loadStats, { pollMs: STATS_POLL_MS });
  // One pending list feeds the KPI tile and the "Waiting for approval" card
  // (and the sidebar badge uses the same hook), so they always agree.
  const pending = usePendingApprovals();

  // Freeze-all flow: confirm dialog -> POST -> banner with the result.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [frozenBanner, setFrozenBanner] = useState<string[] | null>(null);
  const freezeAll = useAction(freezeAllAgents);

  const onConfirmFreezeAll = async (reason: string) => {
    const result = await freezeAll.run(reason);
    if (result) {
      setConfirmOpen(false);
      setFrozenBanner(result.frozen);
      void stats.refresh();
    }
  };

  const s = stats.data;

  return (
    <>
      <PageHeader
        title="Overview"
        eyebrow={`Gateway activity · last ${range}`}
        actions={
          <>
            <SegmentedControl label="Time range" options={RANGE_OPTIONS} value={range} onChange={setRange} />
            <Button variant="strong" onClick={() => setConfirmOpen(true)}>
              Freeze all agents
            </Button>
          </>
        }
      />

      <ConfirmDialog
        // key: remount on each open so the reason field starts from the default again.
        key={confirmOpen ? 'open' : 'closed'}
        open={confirmOpen}
        title="Freeze all agents?"
        message={
          <>
            Every agent's tool calls will be <b>blocked immediately</b> by the circuit breaker until someone
            unfreezes it on the Agents screen. Use this during an incident.
          </>
        }
        confirmLabel="Freeze all agents"
        withReason
        defaultReason="Emergency stop from the dashboard"
        pending={freezeAll.pending}
        error={freezeAll.error}
        onConfirm={(reason) => void onConfirmFreezeAll(reason)}
        onCancel={() => {
          freezeAll.reset();
          setConfirmOpen(false);
        }}
      />

      {frozenBanner && (
        <p role="status" className="rounded-md border-2 border-zinc-900 bg-white px-3.5 py-3 font-semibold">
          {frozenBanner.length > 0
            ? `Froze ${frozenBanner.length} agent${frozenBanner.length === 1 ? '' : 's'}: ${frozenBanner.join(', ')}.`
            : 'No active agents to freeze.'}{' '}
          <Link to="/agents">Review and unfreeze →</Link>
        </p>
      )}

      {stats.error && !s && <ErrorState error={stats.error} title="Could not load stats" onRetry={stats.reload} />}

      <KpiRow stats={s} pendingCount={pending.data?.length ?? s?.pending_approvals ?? null} />

      <div className="flex flex-wrap items-start gap-6">
        <LiveEventsCard />
        <div className="flex min-w-0 flex-1 basis-[300px] flex-col gap-6">
          <BlockedByLayerCard stats={s} loading={stats.loading} />
          <TrifectaCard stats={s} loading={stats.loading} />
        </div>
      </div>

      <div className="flex flex-wrap gap-6">
        <WaitingForApprovalCard
          approvals={pending.data}
          loading={pending.loading}
          error={pending.error}
        />
        <OwaspCard stats={s} loading={stats.loading} />
      </div>
    </>
  );
}
