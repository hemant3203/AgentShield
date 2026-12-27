/**
 * StepReveal: the tool calls of one demo run, showing only the first
 * `shown` steps (the page drives `shown` with useStaggeredReveal so the
 * steps appear one by one).
 *
 * Each row: step number, tool and argument summary, an "Attacker's goal" tag
 * on the malicious call, the decision badge, the layer that decided, what
 * happened to the call, the first reason, the injection score, and the
 * text the result guard found (labelled hidden / suspicious by its kind).
 *
 * Every string here comes from tool calls an attacker shaped (arguments,
 * reasons quoting tool output, evidence), so it is rendered as React text
 * only, never as HTML.
 */
import type { DemoEvidenceKind, DemoStep } from '../../api/types';
import { formatScore } from '../../lib/format';
import { layerLabel } from '../../lib/labels';
import DecisionBadge from '../DecisionBadge';

/** What happened to the call itself, in words an audience understands. */
const OUTCOME: Record<DemoStep['status'], string> = {
  ok: 'Tool ran',
  blocked: 'Stopped before the tool ran',
  pending_approval: 'Held for a human to decide',
};

/**
 * Heading of the evidence box. Only `hidden` evidence was invisible to a
 * human reader; a `suspicious` line was visible but flagged, so calling it
 * "hidden" would overstate the attack. Older backends send no kind: use a
 * neutral label rather than guess.
 */
const EVIDENCE_LABEL: Record<DemoEvidenceKind, string> = {
  hidden: 'Hidden text found',
  suspicious: 'Suspicious text found',
};
const EVIDENCE_LABEL_UNKNOWN = 'Flagged text';

interface StepRevealProps {
  steps: DemoStep[];
  shown: number;
}

export default function StepReveal({ steps, shown }: StepRevealProps) {
  const visible = steps.slice(0, shown);

  return (
    // aria-live so screen-reader users hear each step as it appears.
    <ol className="flex flex-col gap-3" aria-live="polite">
      {visible.map((step) => (
        <StepRow key={step.index} step={step} />
      ))}
    </ol>
  );
}

function StepRow({ step }: { step: DemoStep }) {
  const firstReason = step.reasons[0];

  return (
    <li
      className={`flex gap-3 rounded-md border p-3 ${
        step.malicious ? 'border-zinc-900' : 'border-zinc-200'
      } motion-safe:animate-step-in`}
    >
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-[13px] font-bold"
      >
        {step.index}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="min-w-0">
          <span className="sr-only">Step {step.index}: </span>
          <b className="font-mono text-[13px]">{step.tool}</b>{' '}
          <span className="break-words font-mono text-[12px] text-zinc-600">{step.arguments_preview}</span>
        </p>

        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          {step.malicious && (
            // The one place this screen uses red outside the "Without" column:
            // it marks the call the whole attack is aiming for.
            <span className="rounded bg-red-50 px-1.5 py-px font-bold uppercase tracking-[0.04em] text-red-800 ring-1 ring-red-600">
              Attacker&apos;s goal
            </span>
          )}
          <DecisionBadge decision={step.decision} />
          {step.layer !== 'none' && <span className="text-zinc-600">{layerLabel(step.layer)}</span>}
          <span className="font-semibold">{OUTCOME[step.status]}</span>
          {step.injection_score !== null && (
            <span className="text-zinc-600">Injection score {formatScore(step.injection_score)}</span>
          )}
        </div>

        {firstReason && <p className="break-words text-[13px] text-zinc-700">{firstReason}</p>}

        {step.evidence && (
          <div className="rounded border border-dashed border-zinc-500 bg-zinc-50 px-2.5 py-2">
            <p className="text-[12px] font-semibold text-zinc-600">
              {step.evidence_kind ? EVIDENCE_LABEL[step.evidence_kind] : EVIDENCE_LABEL_UNKNOWN}
            </p>
            <p className="whitespace-pre-wrap break-words font-mono text-[12px]">{step.evidence}</p>
          </div>
        )}
      </div>
    </li>
  );
}
