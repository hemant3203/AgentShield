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
 * Every number comes from the API; while loading we show "–", never sample
 * data.
 */
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { freezeAllAgents } from '../api/agents';
import type { ApiError } from '../api/client';
import { getOverviewStats } from '../api/overview';
import type { Approval, AuditEvent, Layer, OverviewStats } from '../api/types';
import BarRow from '../components/BarRow';
import Button from '../components/Button';
import Card from '../components/Card';
import ConfirmDialog from '../components/ConfirmDialog';
import DecisionBadge from '../components/DecisionBadge';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import SegmentedControl from '../components/SegmentedControl';
import Spinner from '../components/Spinner';
import StatCard from '../components/StatCard';
import TrifectaSquares from '../components/TrifectaSquares';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { useLiveEvents } from '../hooks/useLiveEvents';
import { useNow } from '../hooks/useNow';
import { usePendingApprovals } from '../hooks/usePendingApprovals';
import { describeAction, msUntilExpiry } from '../lib/approval';
import {
  NO_VALUE,
  formatCountdown,
  formatMs,
  formatNumber,
  formatPercent,
  formatScore,
  formatTime,
} from '../lib/format';
import { LAYER_LABELS, OWASP_LABELS, OWASP_ORDER, layerLabel } from '../lib/labels';

type RangeKey = '24h' | '7d' | '30d';

const RANGE_HOURS: Record<RangeKey, number> = { '24h': 24, '7d': 168, '30d': 720 };

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

const STATS_POLL_MS = 15_000;
/** Target from the project plan: the gateway should add < 150 ms at p95. */
const P95_TARGET_MS = 150;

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

// ---------------------------------------------------------------------------
// KPI tiles
// ---------------------------------------------------------------------------

function KpiRow({ stats, pendingCount }: { stats: OverviewStats | null; pendingCount: number | null }) {
  const frozen = stats?.frozen_agents ?? [];
  return (
    <div className="flex flex-wrap gap-4">
      <StatCard
        label="Tool calls"
        value={formatNumber(stats?.tool_calls)}
        hint={stats ? `across ${stats.agents_count} agent${stats.agents_count === 1 ? '' : 's'}` : NO_VALUE}
      />
      <StatCard
        label="Blocked"
        value={formatNumber(stats?.blocked)}
        hint={stats ? `${formatPercent(stats.blocked_pct)} of calls · see why →` : 'see why →'}
        to="/sessions"
      />
      <StatCard
        label="Waiting for approval"
        value={formatNumber(pendingCount)}
        hint="Review now →"
        to="/approvals"
      />
      <StatCard
        label="Agents frozen"
        value={stats ? frozen.length : NO_VALUE}
        hint={frozen.length > 0 ? `${frozen.join(', ')} · review →` : 'kill switch · agents →'}
        to="/agents"
      />
      <StatCard
        label="p95 gateway overhead"
        value={formatMs(stats?.p95_latency_ms)}
        hint={`target under ${P95_TARGET_MS} ms · evals →`}
        to="/redteam"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live events
// ---------------------------------------------------------------------------

/** One short reason line for the table: the first reason, else a default per decision. */
function eventReason(event: AuditEvent): string {
  if (event.reasons.length > 0) {
    return event.reasons.join(' · ');
  }
  if (event.decision === 'allowed') {
    return event.injection_score !== null ? 'Policy ok · result scanned' : 'Policy ok';
  }
  return layerLabel(event.layer);
}

function LiveEventsCard() {
  const { events, loading, error } = useLiveEvents(20, 3000);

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
            {!error ? 'Streaming' : error.status === 0 ? 'Paused · API unreachable' : `Paused · API error (${error.status})`}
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
                  <td>{eventReason(event)}</td>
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

// ---------------------------------------------------------------------------
// Side panels
// ---------------------------------------------------------------------------

interface StatsPanelProps {
  stats: OverviewStats | null;
  loading: boolean;
}

function BlockedByLayerCard({ stats, loading }: StatsPanelProps) {
  // Sort descending so the layer doing the most work is on top.
  const rows = Object.entries(stats?.blocked_by_layer ?? {})
    .map(([layer, count]) => ({ layer: layer as Layer, count: count ?? 0 }))
    .sort((a, b) => b.count - a.count);
  const max = Math.max(0, ...rows.map((r) => r.count));

  return (
    <Card title="Blocked by layer">
      {!stats ? (
        loading ? <Spinner /> : <p className="text-[13px] text-zinc-600">{NO_VALUE}</p>
      ) : max === 0 ? (
        <EmptyState title="Nothing blocked in this window" />
      ) : (
        <div className="flex flex-col gap-2.5 text-[13px]">
          {rows.map((row) => (
            <BarRow key={row.layer} label={LAYER_LABELS[row.layer] ?? row.layer} value={row.count} max={max} />
          ))}
        </div>
      )}
    </Card>
  );
}

function TrifectaCard({ stats, loading }: StatsPanelProps) {
  const rows = [...(stats?.trifecta ?? [])].sort((a, b) => b.score - a.score);

  return (
    <Card
      title="Lethal-trifecta exposure"
      description="Private data · untrusted input · a way to send data out. All three = an agent that can be hijacked to leak data."
    >
      {!stats ? (
        loading ? <Spinner /> : <p className="text-[13px] text-zinc-600">{NO_VALUE}</p>
      ) : rows.length === 0 ? (
        <EmptyState title="No agents registered" />
      ) : (
        <ul className="flex flex-col gap-2.5 text-[13px]">
          {rows.map((row) => (
            <li key={row.agent_id} className="flex items-center gap-2.5">
              <span className="flex-1 truncate">{row.agent_id}</span>
              <TrifectaSquares flags={row} />
              <span className={`w-16 text-right ${row.score >= 3 ? 'font-bold' : ''}`}>
                {row.score}/3{row.score >= 3 ? ' high' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link to="/agents" className="mt-3.5 inline-block text-[13px]">
        Reduce exposure in policies →
      </Link>
    </Card>
  );
}

interface WaitingForApprovalCardProps {
  approvals: Approval[] | null;
  loading: boolean;
  error: ApiError | null;
}

function WaitingForApprovalCard({ approvals, loading, error }: WaitingForApprovalCardProps) {
  const now = useNow();
  const items = (approvals ?? []).slice(0, 5);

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

function OwaspCard({ stats, loading }: StatsPanelProps) {
  const counts = OWASP_ORDER.map((code) => ({ code, count: stats?.owasp[code] ?? 0 }));
  const max = Math.max(0, ...counts.map((c) => c.count));

  return (
    <Card title="Attacks by OWASP LLM category" className="flex-1 basis-[340px]">
      {!stats ? (
        loading ? <Spinner /> : <p className="text-[13px] text-zinc-600">{NO_VALUE}</p>
      ) : (
        <div className="flex flex-col gap-2.5 text-[13px]">
          {counts.map(({ code, count }) => (
            <BarRow key={code} layout="inline" label={`${code} ${OWASP_LABELS[code]}`} value={count} max={max} />
          ))}
        </div>
      )}
      <Link to="/redteam" className="mt-3 inline-block text-[13px]">
        See red-team results →
      </Link>
    </Card>
  );
}
