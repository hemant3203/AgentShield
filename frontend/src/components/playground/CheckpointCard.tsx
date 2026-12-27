/**
 * CheckpointCard: one of the 8 checkpoints in the Playground pipeline.
 *
 * A numbered dot on the pipeline line plus a card with:
 * - the checkpoint's number, name and the catalog's plain sentence (muted),
 *   so the audience learns what each checkpoint asks even before a call;
 * - once revealed, the status (pass ✓ green, fail ✗ red, warn ! amber,
 *   skip – grey), the response's plain-English explanation for this step
 *   and the gateway's technical detail in small print;
 * - "Switched off" styling (dashed, grey) when the user turned off the
 *   layer(s) acting here, so a pass is never mistaken for a real check.
 *
 * Status is always written as text next to the icon, so colour is never
 * the only signal. Explanations and details can quote tool output an
 * attacker shaped, so they are rendered as React text only.
 */
import type { PlaygroundLayer, Step, StepStatus } from '../../api/types';

/** idle: no call yet · waiting: the call's result is still being revealed · revealed: show status. */
export type CheckpointPhase = 'idle' | 'waiting' | 'revealed';

const STATUS: Record<StepStatus, { icon: string; label: string; dot: string; card: string; text: string }> = {
  pass: {
    icon: '✓',
    label: 'Passed',
    dot: 'bg-emerald-600 text-white',
    card: 'border border-emerald-600',
    text: 'text-emerald-700',
  },
  fail: {
    icon: '✗',
    label: 'Stopped here',
    dot: 'bg-red-600 text-white',
    card: 'border-2 border-red-600',
    text: 'text-red-700',
  },
  warn: {
    icon: '!',
    label: 'Warning',
    // zinc-900 turns near-white in dark mode, which is unreadable on
    // amber-500 (amber stays bright in both themes); `white` is the dark
    // card surface there, so the "!" stays dark on amber in both themes.
    dot: 'bg-amber-500 text-zinc-900 dark:text-white',
    card: 'border-2 border-amber-500',
    text: 'text-amber-800',
  },
  skip: {
    icon: '–',
    label: 'Not run',
    dot: 'bg-zinc-200 text-zinc-600',
    card: 'border border-zinc-300',
    text: 'text-zinc-600',
  },
};

interface CheckpointCardProps {
  number: number;
  name: string;
  /** The catalog's one-sentence description of this checkpoint. */
  plain: string;
  phase: CheckpointPhase;
  /** The step as the gateway reported it (absent = it did not run). */
  step?: Step;
  /** The response's plain-English explanation for this step. */
  explanation?: string;
  /** Layers acting at this checkpoint that were switched off for this call. */
  switchedOff: PlaygroundLayer[];
  /** Every layer acting here was off: the checkpoint did not really check. */
  fullyOff: boolean;
  /** Draw the pipeline line down to the next checkpoint. */
  last: boolean;
}

export default function CheckpointCard({
  number,
  name,
  plain,
  phase,
  step,
  explanation,
  switchedOff,
  fullyOff,
  last,
}: CheckpointCardProps) {
  const revealed = phase === 'revealed';
  const status: StepStatus = step?.status ?? 'skip';
  const look = STATUS[status];
  const offLook = revealed && fullyOff;

  const dotClass = !revealed
    ? 'border-2 border-zinc-300 bg-white text-zinc-600'
    : offLook
      ? 'border-2 border-dashed border-zinc-400 bg-white text-zinc-500'
      : look.dot;
  const cardClass = !revealed
    ? 'border border-zinc-300'
    : offLook
      ? 'border border-dashed border-zinc-400 bg-zinc-50'
      : look.card;

  return (
    <li className="relative flex gap-3">
      {!last && (
        // The pipeline line, from this dot to the next one (the list's gap is 12px).
        <span aria-hidden="true" className="absolute -bottom-3 left-[19px] top-10 w-0.5 bg-zinc-300" />
      )}
      <span
        aria-hidden="true"
        className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${dotClass} ${
          phase === 'waiting' ? 'motion-safe:animate-pulse' : ''
        }`}
      >
        {revealed && !offLook ? look.icon : number}
      </span>

      <div className={`min-w-0 flex-1 rounded-lg bg-white px-4 py-3 ${cardClass} ${revealed ? 'motion-safe:animate-step-in' : ''}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="text-[15px] font-semibold">
            <span className="text-zinc-500">{number} · </span>
            {name}
          </h3>
          <span className={`text-[12px] font-bold uppercase tracking-[0.04em] ${revealed ? (offLook ? 'text-zinc-600' : look.text) : 'text-zinc-500'}`}>
            {revealed && <span aria-hidden="true">{offLook ? '○ ' : `${look.icon} `}</span>}
            {phase === 'idle' ? '' : phase === 'waiting' ? 'Checking…' : offLook ? 'Switched off' : look.label}
          </span>
        </div>
        <p className="text-[12px] text-zinc-600">{plain}</p>

        {revealed && (
          <>
            {switchedOff.length > 0 && (
              <p className="mt-2 inline-block rounded border border-dashed border-zinc-500 px-2 py-0.5 text-[12px] font-semibold text-zinc-700">
                {switchedOff.map((l) => l.label).join(' and ')} switched off for this call
              </p>
            )}
            {(explanation || !step) && (
              <p className="mt-2 break-words text-[14px] text-zinc-900">
                {explanation || 'This checkpoint did not run for this call.'}
              </p>
            )}
            {step?.detail && (
              <p className="mt-1 break-words font-mono text-[11px] text-zinc-500">
                <span className="sr-only">Technical detail: </span>
                {step.detail}
              </p>
            )}
          </>
        )}
      </div>
    </li>
  );
}
