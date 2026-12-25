/**
 * BlockedByLayerCard: how many calls each pipeline layer blocked in the
 * selected window, as plain-div bars.
 */
import type { Layer, OverviewStats } from '../../api/types';
import { NO_VALUE } from '../../lib/format';
import { BLOCKING_LAYERS, LAYER_LABELS } from '../../lib/labels';
import BarRow from '../BarRow';
import Card from '../Card';
import EmptyState from '../EmptyState';
import Spinner from '../Spinner';

/** Position in the pipeline; layers not in BLOCKING_LAYERS go last. */
function pipelineIndex(layer: Layer): number {
  const index = BLOCKING_LAYERS.indexOf(layer);
  return index === -1 ? BLOCKING_LAYERS.length : index;
}

interface BlockedByLayerCardProps {
  stats: OverviewStats | null;
  loading: boolean;
}

export default function BlockedByLayerCard({ stats, loading }: BlockedByLayerCardProps) {
  // Most blocks first, so the layer doing the most work is on top; equal
  // counts keep pipeline order so the chart does not reshuffle between polls.
  const rows = Object.entries(stats?.blocked_by_layer ?? {})
    .map(([layer, count]) => ({ layer: layer as Layer, count: count ?? 0 }))
    .sort((a, b) => b.count - a.count || pipelineIndex(a.layer) - pipelineIndex(b.layer));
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
            // `?? row.layer`: show the raw name for a layer the backend added later.
            <BarRow key={row.layer} label={LAYER_LABELS[row.layer] ?? row.layer} value={row.count} max={max} />
          ))}
        </div>
      )}
    </Card>
  );
}
