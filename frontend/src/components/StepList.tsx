/**
 * StepList: the pipeline steps of one tool call with ✓ ✗ ! – markers.
 *
 * The backend reports the steps it ran. To always show the full 8-step
 * picture (as in the wireframe), steps it did not report are filled in from
 * PIPELINE_STEPS as "not run". Pass `onlyReported` for the policy simulator,
 * which by design only runs steps 2-5.
 */
import type { Step, StepStatus } from '../api/types';
import { PIPELINE_STEPS } from '../lib/pipeline';

const MARKERS: Record<StepStatus, { symbol: string; label: string }> = {
  pass: { symbol: '✓', label: 'passed' },
  fail: { symbol: '✗', label: 'failed' },
  warn: { symbol: '!', label: 'warning' },
  skip: { symbol: '–', label: 'skipped' },
};

interface StepListProps {
  steps: Step[];
  onlyReported?: boolean;
}

export default function StepList({ steps, onlyReported = false }: StepListProps) {
  const byNumber = new Map(steps.map((s) => [s.step, s]));
  const rows: Step[] = onlyReported
    ? [...steps].sort((a, b) => a.step - b.step)
    : PIPELINE_STEPS.map(
        (p) => byNumber.get(p.step) ?? { step: p.step, name: p.name, status: 'skip', detail: 'not run' },
      );

  return (
    <ol className="flex flex-col gap-2 text-[13px]">
      {rows.map((s) => {
        const marker = MARKERS[s.status];
        const muted = s.status === 'skip';
        return (
          <li key={s.step} className={`flex gap-2.5 ${muted ? 'text-zinc-600' : ''}`}>
            <b className="w-4 shrink-0" aria-hidden="true">
              {marker.symbol}
            </b>
            <span>
              <span className="sr-only">Step {s.step}, {marker.label}: </span>
              {muted ? s.name : <b>{s.name}</b>}
              {s.detail ? ` · ${s.detail}` : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
