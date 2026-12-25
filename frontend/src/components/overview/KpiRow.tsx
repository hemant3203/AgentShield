/**
 * KpiRow: the five KPI tiles at the top of the Overview. Values come from
 * GET /v1/stats/overview except "Waiting for approval", which uses the live
 * pending list so it matches the sidebar badge.
 */
import type { OverviewStats } from '../../api/types';
import { NO_VALUE, formatMs, formatNumber, formatPercent } from '../../lib/format';
import StatCard from '../StatCard';

/** Target from the project plan: the gateway should add < 150 ms at p95. */
const P95_TARGET_MS = 150;

interface KpiRowProps {
  stats: OverviewStats | null;
  pendingCount: number | null;
}

export default function KpiRow({ stats, pendingCount }: KpiRowProps) {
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
      <StatCard label="Waiting for approval" value={formatNumber(pendingCount)} hint="Review now →" to="/approvals" />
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
