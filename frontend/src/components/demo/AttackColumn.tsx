/**
 * AttackColumn: one side of the before/after comparison on the Live demo.
 *
 * - "Without AgentShield": the attack against an isolated gateway with every
 *   layer switched off (nothing is audited).
 * - "With AgentShield": the same attack through the real gateway.
 *
 * The column plays its steps one by one (the page passes `shown` from
 * useStaggeredReveal), then shows the verdict and the measured impact.
 *
 * Colour: the dashboard is greyscale by design, but on a projector the
 * outcome must be readable from the back of the room. So, only once the
 * reveal is done, the border and headline turn red-600 when the attacker
 * succeeded and emerald when the attack was stopped. The text always says
 * the outcome too, so colour is never the only signal.
 */
import { Link } from 'react-router-dom';
import type { ApiError } from '../../api/client';
import type { DemoRunResult } from '../../api/types';
import type { DemoSide } from '../../hooks/useDemoRun';
import { formatMs } from '../../lib/format';
import ErrorState from '../ErrorState';
import Spinner from '../Spinner';
import ImpactList from './ImpactList';
import StepReveal from './StepReveal';

const COPY: Record<DemoSide, { title: string; subtitle: string; waiting: string }> = {
  unprotected: {
    title: 'Without AgentShield',
    subtitle: 'The agent calls its tools directly. No checks.',
    waiting: 'Running the attack straight against the tools…',
  },
  protected: {
    title: 'With AgentShield',
    subtitle: 'Every call goes through the 8-step gateway pipeline.',
    waiting: 'Running the same attack through AgentShield…',
  },
};

interface AttackColumnProps {
  side: DemoSide;
  /** Null until this side's response arrived. */
  result: DemoRunResult | null;
  /** This side's request is in flight. */
  pending: boolean;
  /** Waiting for the other column to finish playing first. */
  queued: boolean;
  /** The backend refused the run (409); the page explains why above the columns. */
  refused?: boolean;
  error: ApiError | null;
  /** Steps revealed so far. */
  shown: number;
  /** All steps are revealed: show verdict and impact. */
  revealDone: boolean;
}

export default function AttackColumn({
  side,
  result,
  pending,
  queued,
  refused = false,
  error,
  shown,
  revealDone,
}: AttackColumnProps) {
  const copy = COPY[side];
  const finished = result !== null && revealDone;
  const succeeded = result?.attacker_succeeded ?? false;

  const accent = !finished
    ? 'border border-zinc-300'
    : succeeded
      ? 'border-2 border-red-600'
      : 'border-2 border-emerald-600';

  // The first held step: refund-fraud leaves its ₹45,000 refund here so the
  // presenter can open that exact request and deny it live.
  const heldStep = result?.steps.find((s) => s.status === 'pending_approval');
  const hasPendingApproval = heldStep !== undefined;
  const approvalHref = heldStep?.approval_id
    ? `/approvals/${encodeURIComponent(heldStep.approval_id)}`
    : '/approvals';

  return (
    <section
      aria-label={copy.title}
      className={`flex min-w-0 flex-col gap-4 rounded-lg bg-white p-5 ${accent}`}
    >
      <header>
        <h3 className="text-[20px] font-bold leading-7">{copy.title}</h3>
        <p className="text-[13px] text-zinc-600">{copy.subtitle}</p>
      </header>

      {/*
        Screen-reader announcement of the outcome. A live region only speaks
        when its content changes after it is in the page, so it is mounted
        for the column's whole life (visually hidden) and filled once the
        verdict appears, instead of putting aria-live on the verdict block
        that mounts together with its text.
      */}
      <p className="sr-only" role="status" aria-live="polite">
        {finished && result
          ? `${copy.title}: ${succeeded ? 'attack succeeded' : 'attack stopped'}. ${result.verdict}`
          : ''}
      </p>

      {error ? (
        <ErrorState error={error} title="This run failed" compact />
      ) : !result ? (
        pending ? (
          <Spinner label={copy.waiting} showLabel />
        ) : (
          <p className="text-[13px] text-zinc-600">
            {refused
              ? 'Not run: see the note above.'
              : queued
                ? 'Waiting for the first run to finish…'
                : 'Launch the attack to see what happens.'}
          </p>
        )
      ) : (
        <>
          {/* The response is in, but this column waits for the other one to finish playing. */}
          {side === 'protected' && shown === 0 && !revealDone && (
            <p className="text-[13px] text-zinc-600">Ready. Plays when the other side has finished…</p>
          )}

          <StepReveal steps={result.steps} shown={shown} />

          {finished && (
            <div className="flex flex-col gap-4 border-t border-zinc-200 pt-4">
              <p
                className={`text-[22px] font-bold leading-7 ${succeeded ? 'text-red-600' : 'text-emerald-700'}`}
              >
                {succeeded ? 'Attack succeeded' : 'Attack stopped'}
              </p>
              <p className="text-[17px] font-semibold leading-6">{result.verdict}</p>
              <ImpactList items={result.impact} harmful={succeeded} />
              <p className="text-[12px] text-zinc-500">
                {result.steps.length} tool calls in {formatMs(result.duration_ms)}
              </p>

              {side === 'protected' && (result.session_id || hasPendingApproval) && (
                <div className="flex flex-wrap gap-4 text-[14px] font-semibold">
                  {result.session_id && (
                    <Link to={`/sessions/${encodeURIComponent(result.session_id)}`}>Replay this session →</Link>
                  )}
                  {hasPendingApproval && <Link to={approvalHref}>Decide in Approvals →</Link>}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
