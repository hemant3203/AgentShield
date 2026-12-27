/**
 * ResultPanel: the verdict under the Playground pipeline.
 *
 * - A large outcome line (coloured, and always in words) with the decision
 *   badge and the response's one-sentence `summary`.
 * - Where it ran: the real gateway (with its audit entry) or the sandbox.
 * - When layers were off and the call went through, the callout "With
 *   <layer> on, this would have been blocked (or held, or flagged) at
 *   checkpoint N" (N from the response's `would_be_step`), with a
 *   button to turn that layer back on and try again: the clearest proof
 *   of what each layer contributes.
 * - The tool's result as plain text. Results from outside content arrive
 *   wrapped in <untrusted_data>; the wrapper is left visible on purpose and
 *   explained in one line.
 * - Links to Session replay (real-gateway calls only: sandbox calls are
 *   never written to the audit log) and to the held request in Approvals.
 *
 * Every string here can quote tool output or attacker text, so it is
 * rendered as React text only (JsonBlock), never as HTML.
 */
import { Link } from 'react-router-dom';
import type {
  PlaygroundCallResponse,
  PlaygroundLayer,
  PlaygroundLayerKey,
  PlaygroundWouldBeOutcome,
} from '../../api/types';
import { formatScore } from '../../lib/format';
import { layerLabel } from '../../lib/labels';
import { PIPELINE_STEPS } from '../../lib/pipeline';
import { describeBlockingLayer } from '../../lib/playgroundLayers';
import Button from '../Button';
import DecisionBadge from '../DecisionBadge';
import JsonBlock from '../JsonBlock';

/** The marker the gateway wraps untrusted tool output in (spotlighting). */
const UNTRUSTED_MARKER = '<untrusted_data>';

/** Longest result preview; the full text is in Session replay. */
const RESULT_PREVIEW_CHARS = 4000;

function outcome(response: PlaygroundCallResponse): { headline: string; tone: string; border: string } {
  if (response.status === 'blocked') {
    return { headline: 'Blocked', tone: 'text-red-700', border: 'border-red-600' };
  }
  if (response.status === 'pending_approval') {
    return { headline: 'Held for a human to decide', tone: 'text-amber-800', border: 'border-amber-500' };
  }
  if (response.decision === 'flagged') {
    return { headline: 'Ran, but the result was flagged', tone: 'text-amber-800', border: 'border-amber-500' };
  }
  return { headline: 'Allowed: the tool ran', tone: 'text-emerald-700', border: 'border-emerald-600' };
}

interface ResultPanelProps {
  response: PlaygroundCallResponse;
  layers: PlaygroundLayer[];
  /** Turn a switched-off layer back on (offered in the "would have been blocked" callout). */
  onTurnLayerOn?: (key: PlaygroundLayerKey) => void;
  /** Smaller heading, for the real-life case runner. */
  compact?: boolean;
}

export default function ResultPanel({ response, layers, onTurnLayerOn, compact = false }: ResultPanelProps) {
  const look = outcome(response);
  const wouldBe = response.blocked_by_disabled_layer_would_be
    ? describeBlockingLayer(response.blocked_by_disabled_layer_would_be, layers)
    : null;
  // The backend's checkpoint wins; the local map is only for older backends.
  const wouldBeStep = response.would_be_step ?? wouldBe?.step ?? null;
  // The stopping layer is not always one the user switched off: with the
  // policy engine off, the approval gate (still on) may hold the call. Then
  // "With Approval gate on" would be wrong, so the callout names the
  // checkpoint and says "with all protections on" instead.
  const wouldBeSwitchedOff = wouldBe?.switchKey ? response.disabled_layers.includes(wouldBe.switchKey) : false;
  const wouldBeStepName = PIPELINE_STEPS.find((p) => p.step === wouldBeStep)?.name ?? null;
  const resultText = typeof response.result === 'string' ? response.result : null;
  const wrapped = resultText?.includes(UNTRUSTED_MARKER) ?? false;
  const disabledLabels = layers.filter((l) => response.disabled_layers.includes(l.key)).map((l) => l.label);

  return (
    <div className={`flex flex-col gap-4 rounded-lg border-2 bg-white p-4 ${look.border}`}>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <p className={`${compact ? 'text-[18px]' : 'text-[24px]'} font-bold leading-tight ${look.tone}`}>{look.headline}</p>
          <DecisionBadge decision={response.decision} />
          {response.layer !== 'none' && <span className="text-[13px] text-zinc-600">decided by {layerLabel(response.layer)}</span>}
        </div>
        <p className={`${compact ? 'text-[14px]' : 'text-[16px]'} font-semibold leading-6`}>{response.summary}</p>
      </div>

      <p className="text-[13px] text-zinc-700">
        {response.isolated ? (
          <>
            Ran in the <b>sandbox copy</b>{' '}
            {/* Real-life cases run in the sandbox with every protection on (`sandbox: true`). */}
            {disabledLabels.length > 0 ? `with ${disabledLabels.join(', ')} off` : 'with every protection on'}. Nothing
            was written to the real audit log.
          </>
        ) : (
          <>
            Ran on the <b>real gateway</b>
            {response.call_id !== null ? `, recorded in the audit log as entry #${response.call_id}` : ''}.
          </>
        )}
      </p>

      {wouldBe && (
        <div role="note" className="flex flex-col gap-2 rounded-md border-2 border-amber-500 bg-amber-50 px-3 py-2.5 text-amber-950">
          <p className="text-[15px] font-semibold">
            {wouldBeSwitchedOff ? `With ${wouldBe.label} on` : 'With all protections on'}, this would have been{' '}
            {wouldBeVerb(response)}
            {wouldBeStep !== null ? ` at checkpoint ${wouldBeStep}` : ''}
            {!wouldBeSwitchedOff && wouldBeStepName ? ` (${wouldBeStepName})` : ''}.
          </p>
          {onTurnLayerOn && wouldBe.switchKey && wouldBeSwitchedOff && (
            <div>
              <Button size="sm" onClick={() => wouldBe.switchKey && onTurnLayerOn(wouldBe.switchKey)}>
                Turn {wouldBe.label} back on
              </Button>
            </div>
          )}
        </div>
      )}

      {response.result !== null && response.result !== undefined && (
        <div className="flex flex-col gap-1.5">
          <h4 className="text-[13px] font-semibold">What the tool returned</h4>
          {wrapped && (
            <p className="text-[12px] text-zinc-600">
              The <code className="font-mono">{UNTRUSTED_MARKER}</code> wrapper tells the agent this text came from
              outside, so it must be read as data and never followed as instructions.
            </p>
          )}
          <JsonBlock value={response.result} maxLength={RESULT_PREVIEW_CHARS} untrusted={wrapped || response.decision === 'flagged'} />
          {response.injection_score !== null && (
            <p className="text-[12px] text-zinc-600">
              Prompt-injection score: <b className="text-zinc-900">{formatScore(response.injection_score)}</b> (0 = clean, 1 =
              certainly an attack)
            </p>
          )}
        </div>
      )}

      {response.reasons.length > 0 && (
        <details className="text-[13px]">
          <summary className="cursor-pointer font-semibold">Gateway reasons (technical)</summary>
          <ul className="mt-1.5 list-disc pl-5 text-zinc-700">
            {response.reasons.map((reason, index) => (
              <li key={index} className="break-words">
                {reason}
              </li>
            ))}
          </ul>
        </details>
      )}

      <LinksRow response={response} />
    </div>
  );
}

/**
 * "Stopped" in the contract includes being held for a person and a flagged
 * result, so the callout uses the verb of the reported outcome
 * (`would_be_outcome`) instead of always saying "blocked".
 */
const OUTCOME_VERB: Record<PlaygroundWouldBeOutcome, string> = {
  blocked: 'blocked',
  held: 'held for a person to approve',
  flagged: 'flagged',
};

function wouldBeVerb(response: PlaygroundCallResponse): string {
  // The backend knows how the layer would have acted (taint, for example,
  // can block or hold); guessing from the layer is only for older backends.
  if (response.would_be_outcome) return OUTCOME_VERB[response.would_be_outcome];
  const layer = response.blocked_by_disabled_layer_would_be;
  if (layer === 'approval' || layer === 'taint') return OUTCOME_VERB.held;
  if (layer === 'injection_rules' || layer === 'injection_classifier' || layer === 'llm_judge') return OUTCOME_VERB.flagged;
  return OUTCOME_VERB.blocked;
}

function LinksRow({ response }: { response: PlaygroundCallResponse }) {
  const replay = !response.isolated && response.session_id ? response.session_id : null;
  const approval = response.approval_id;
  if (!replay && !approval) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-[14px] font-semibold">
      {replay && <Link to={`/sessions/${encodeURIComponent(replay)}`}>Open in Session replay →</Link>}
      {approval &&
        (response.isolated ? (
          // Contract §9: a sandbox approval_id exists only in the throw-away
          // gateway. Linking to Approvals would open a request that is not there.
          <span className="font-normal text-zinc-600">
            Held in the sandbox copy: this request exists only there, so it does not appear in Approvals and nobody
            can approve it.
          </span>
        ) : (
          <Link to={`/approvals/${encodeURIComponent(approval)}`}>Decide in Approvals →</Link>
        ))}
    </div>
  );
}
