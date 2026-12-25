/**
 * BarRow: one horizontal bar of a small bar chart built from plain divs
 * (no chart library needed for counts like "Blocked by layer").
 *
 * - layout "stacked": label and value on one line, 8px bar underneath
 * - layout "inline":  label | bar | value on one line, 12px bar
 *
 * The bar is decorative; the number is always printed as text, and the row
 * gets an aria-label so screen readers hear "Policy engine: 18".
 */
interface BarRowProps {
  label: string;
  value: number;
  /** Value that fills the whole bar (usually the largest value in the chart). */
  max: number;
  layout?: 'stacked' | 'inline';
}

export default function BarRow({ label, value, max, layout = 'stacked' }: BarRowProps) {
  // Guard against max = 0 (no data yet) and keep tiny non-zero values visible.
  const pct = max > 0 ? Math.max(value > 0 ? 3 : 0, Math.round((value / max) * 100)) : 0;

  if (layout === 'inline') {
    return (
      <div className="flex items-center gap-2.5" aria-label={`${label}: ${value}`}>
        <span className="w-40 shrink-0 truncate sm:w-56" title={label}>{label}</span>
        <div className="h-3 flex-1 rounded-sm bg-zinc-200" aria-hidden="true">
          <div className="h-3 rounded-sm bg-zinc-700" style={{ width: `${pct}%` }} />
        </div>
        <b className="w-8 text-right">{value}</b>
      </div>
    );
  }

  return (
    <div aria-label={`${label}: ${value}`}>
      <div className="flex justify-between">
        <span>{label}</span>
        <b>{value}</b>
      </div>
      <div className="mt-1 h-2 rounded bg-zinc-200" aria-hidden="true">
        <div className="h-2 rounded bg-zinc-700" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
