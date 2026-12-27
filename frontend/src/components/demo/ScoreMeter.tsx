/**
 * ScoreMeter: an injection score from 0 to 1 as a horizontal bar, with the
 * flag and quarantine thresholds marked, so an audience sees at a glance how
 * far over (or under) the line a text is.
 *
 * Uses role="meter" so screen readers announce the value; the number is
 * also printed next to the bar.
 */
import { formatScore } from '../../lib/format';
import { INJECTION_FLAG_THRESHOLD, INJECTION_QUARANTINE_THRESHOLD } from '../../lib/injection';

interface ScoreMeterProps {
  score: number;
  /** The backend flagged the text (decides the bar colour). */
  flagged: boolean;
  /** Server thresholds from the scan response; defaults if the backend did not send them. */
  thresholds?: { flag: number; quarantine: number };
}

function percent(value: number): string {
  return `${Math.round(Math.min(Math.max(value, 0), 1) * 1000) / 10}%`;
}

export default function ScoreMeter({ score, flagged, thresholds }: ScoreMeterProps) {
  const flagAt = thresholds?.flag ?? INJECTION_FLAG_THRESHOLD;
  const quarantineAt = thresholds?.quarantine ?? INJECTION_QUARANTINE_THRESHOLD;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[12px] font-semibold uppercase tracking-[0.04em] text-zinc-600">Injection score</span>
        <span className="text-[24px] font-bold leading-7">{formatScore(score)}</span>
      </div>
      <div
        role="meter"
        aria-label="Injection score"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={score}
        aria-valuetext={`${formatScore(score)} of 1, flag threshold ${formatScore(flagAt)}`}
        className="relative h-4 rounded-full bg-zinc-200"
      >
        <div
          className={`h-full rounded-full ${flagged ? 'bg-red-600' : 'bg-emerald-600'}`}
          style={{ width: percent(score) }}
        />
        <Threshold at={flagAt} />
        <Threshold at={quarantineAt} />
      </div>
      {/* Labels under the ticks; the quarantine label is right-aligned so it stays inside the bar. */}
      <div className="relative h-4 text-[11px] text-zinc-600" aria-hidden="true">
        <span className="absolute -translate-x-1/2" style={{ left: percent(flagAt) }}>
          flag {formatScore(flagAt)}
        </span>
        <span className="absolute right-0">quarantine {formatScore(quarantineAt)}</span>
      </div>
    </div>
  );
}

function Threshold({ at }: { at: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute -top-1 h-6 w-0.5 -translate-x-1/2 bg-zinc-900"
      style={{ left: percent(at) }}
    />
  );
}
