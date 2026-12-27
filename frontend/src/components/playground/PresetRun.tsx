/**
 * PresetRun: the result of running one real-life case.
 *
 * Cases always run in a sandbox copy (see usePresetRun), so the header says
 * so in words, and warns if an older backend ran the case for real anyway.
 *
 * One collapsible row per call, in order, each with the story note, the
 * call, its decision and, when opened, the full 8-checkpoint pipeline and
 * the verdict (the same PipelineView / ResultPanel as a single call). Calls
 * appear one by one (useStaggeredReveal, so reduced motion and "Show all"
 * work as elsewhere). Rows that did something interesting (blocked,
 * flagged, held) start open; plain "allowed" rows start closed.
 *
 * Each row also says what was expected for that call (✓ / ✗) when the
 * backend sends `expected_decision`. At the end: "Expected vs what
 * happened" for the whole case (lib/playgroundExpected.ts: exact per call,
 * or read from the `expected` sentence on older backends), with the
 * sentence shown so the audience can check the verdict themselves.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Decision, PlaygroundCheckpoint, PlaygroundLayer, PlaygroundPreset } from '../../api/types';
import type { PresetCallResult, PresetRunState } from '../../hooks/usePresetRun';
import { useStaggeredReveal } from '../../hooks/useStaggeredReveal';
import { formatCall } from '../../lib/format';
import { PIPELINE_STEPS } from '../../lib/pipeline';
import {
  type CallExpectation,
  compareCase,
  DECISION_WORDS,
  type ExpectedComparison,
} from '../../lib/playgroundExpected';
import Button from '../Button';
import DecisionBadge from '../DecisionBadge';
import ErrorState from '../ErrorState';
import Spinner from '../Spinner';
import PipelineView from './PipelineView';
import ResultPanel from './ResultPanel';

/** Slower than the checkpoint reveal: each call is a whole step of the story. */
const CALL_REVEAL_MS = 900;

/** All checkpoints at once inside a case (the calls themselves are what animates). */
const ALL_CHECKPOINTS = PIPELINE_STEPS.length;

function listWords(words: Decision[]): string {
  return words.map((w) => DECISION_WORDS[w]).join(', then ');
}

interface PresetRunProps {
  state: PresetRunState;
  checkpoints: PlaygroundCheckpoint[];
  layers: PlaygroundLayer[];
}

export default function PresetRun({ state, checkpoints, layers }: PresetRunProps) {
  const { preset, results, running } = state;
  const reveal = useStaggeredReveal({
    total: results.length,
    runKey: state.runId,
    intervalMs: CALL_REVEAL_MS,
  });

  if (!preset) {
    return null;
  }

  const visible = results.slice(0, reveal.shown);
  const finished = !running && reveal.done;
  const failed = results.some((r) => r.error !== null);
  const comparison = compareCase(preset, results);
  const offLabels = layers.filter((l) => state.layersOff.includes(l.key)).map((l) => l.label);
  const perCall = comparison.kind === 'per-call' ? comparison.calls : [];

  return (
    <section aria-label={`Run: ${preset.title}`} className="flex flex-col gap-3 border-t border-zinc-200 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[17px] font-semibold">Run: {preset.title}</h3>
        {!reveal.done && results.length > 0 && (
          <Button size="sm" onClick={reveal.revealAll}>
            Show all
          </Button>
        )}
      </div>
      <p className="text-[13px] text-zinc-600">
        {offLabels.length > 0
          ? `Runs in a safe sandbox copy with ${offLabels.join(', ')} off, to show what gets through without them.`
          : 'Runs in a safe sandbox copy with every protection on, so it tells the same story every time.'}{' '}
        All calls share one fresh session
        {state.sessionId ? (
          <>
            {' '}
            <span className="font-mono">{state.sessionId}</span>
          </>
        ) : null}
        .
      </p>
      {state.sandboxIgnored && (
        <p role="note" className="rounded-md border border-dashed border-zinc-500 px-3 py-2 text-[13px]">
          This backend does not support sandbox case runs yet, so the case ran on the <b>real gateway</b> (it is in the
          audit log, and repeating blocking cases can freeze the agent).
          {state.sessionId && finished && (
            <>
              {' '}
              <Link to={`/sessions/${encodeURIComponent(state.sessionId)}`}>Open in Session replay →</Link>
            </>
          )}
        </p>
      )}

      <ol className="flex flex-col gap-3">
        {visible.map((result, index) => (
          <CallRow
            // A new run remounts the rows, so "starts open" is decided per run.
            key={`${state.runId}-${index}`}
            index={index}
            result={result}
            expectation={perCall[index]}
            checkpoints={checkpoints}
            layers={layers}
          />
        ))}
      </ol>

      {(running || results.length > reveal.shown) && (
        <Spinner label={`Playing call ${Math.min(reveal.shown + 1, preset.calls.length)} of ${preset.calls.length}…`} showLabel />
      )}

      {finished && (
        <CaseVerdict preset={preset} comparison={comparison} failed={failed} layersWereOff={offLabels.length > 0} />
      )}
    </section>
  );
}

interface CallRowProps {
  index: number;
  result: PresetCallResult;
  /** Expected vs actual for this call, when the preset says what to expect. */
  expectation?: CallExpectation;
  checkpoints: PlaygroundCheckpoint[];
  layers: PlaygroundLayer[];
}

function CallRow({ index, result, expectation, checkpoints, layers }: CallRowProps) {
  const { call, response, error } = result;
  const [open, setOpen] = useState(() => error !== null || (response !== null && response.decision !== 'allowed'));
  const panelId = `pg-case-call-${index}`;

  return (
    <li className="rounded-lg border border-zinc-300 bg-white motion-safe:animate-step-in">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-touch w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-zinc-50"
      >
        <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-[13px] font-bold">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold">{call.note}</span>
          <span className="block break-words font-mono text-[12px] text-zinc-600">
            {call.agent_id}: {formatCall(call.tool, call.arguments, 90)}
          </span>
        </span>
        {expectation && (
          <span className={`text-[12px] font-semibold ${expectation.match ? 'text-emerald-700' : 'text-red-700'}`}>
            {expectation.match ? '✓' : '✗'} expected {DECISION_WORDS[expectation.expected]}
          </span>
        )}
        {response && <DecisionBadge decision={response.decision} />}
        {error && <span className="text-[12px] font-semibold">Not sent</span>}
        <span aria-hidden="true" className="text-zinc-500">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-4 border-t border-zinc-200 p-4">
          {error ? (
            <ErrorState error={error} title="This call could not be sent" compact />
          ) : response ? (
            <>
              <PipelineView
                checkpoints={checkpoints}
                layers={layers}
                response={response}
                shown={ALL_CHECKPOINTS}
                label={`Checkpoints for call ${index + 1}`}
                announce={false}
              />
              <ResultPanel response={response} layers={layers} compact />
            </>
          ) : null}
        </div>
      )}
    </li>
  );
}

interface CaseVerdictProps {
  preset: PlaygroundPreset;
  comparison: ExpectedComparison;
  /** A call could not be sent, so the case stopped early. */
  failed: boolean;
  /** The run had protections switched off ("Run with my switches"). */
  layersWereOff: boolean;
}

/** The final "Expected vs what happened" box of a case run. */
function CaseVerdict({ preset, comparison, failed, layersWereOff }: CaseVerdictProps) {
  const { verdict } = comparison;
  const border =
    failed || verdict === 'unknown' ? 'border-zinc-400' : verdict === 'match' ? 'border-emerald-600' : 'border-amber-500';

  return (
    <div role="status" className={`flex flex-col gap-1.5 rounded-lg border-2 px-4 py-3 ${border}`}>
      <p className="text-[16px] font-bold">
        {failed ? (
          'The case stopped early: one call could not be sent.'
        ) : verdict === 'match' ? (
          <span className="text-emerald-700">✓ Expected vs what happened: match</span>
        ) : verdict === 'differs' ? (
          <span className="text-amber-800">! Expected vs what happened: differs</span>
        ) : (
          'Expected vs what happened: compare below'
        )}
      </p>
      <p className="text-[13px]">
        <b>Expected:</b> {preset.expected}
      </p>

      {comparison.kind === 'per-call' ? (
        <ul className="flex flex-col gap-0.5 text-[13px]">
          {comparison.calls.map((c) => (
            <li key={c.index}>
              <span aria-hidden="true" className={c.match ? 'text-emerald-700' : 'text-red-700'}>
                {c.match ? '✓ ' : '✗ '}
              </span>
              <span className="sr-only">{c.match ? 'As expected: ' : 'Differs: '}</span>
              Call {c.index + 1} ({preset.calls[c.index]?.tool ?? '?'}): expected <b>{DECISION_WORDS[c.expected]}</b>, got{' '}
              <b>{c.actual ? DECISION_WORDS[c.actual] : 'no answer'}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px]">
          <b>What happened:</b> {comparison.happened.length > 0 ? listWords(comparison.happened) : 'no decision'}.
          {verdict === 'differs' && comparison.missing.length > 0 && (
            <> Nothing was {listWords(comparison.missing).replace(/, then /g, ' or ')}.</>
          )}
        </p>
      )}

      {layersWereOff && verdict === 'differs' && (
        <p className="text-[12px] text-zinc-600">
          The expected outcome assumes every protection is on. Some were off for this run, so a difference is exactly
          what switching them off shows.
        </p>
      )}
    </div>
  );
}
