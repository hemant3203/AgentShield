/**
 * PipelineView: the 8 checkpoints of one Playground call as a vertical
 * pipeline (cards joined by a line).
 *
 * Before any call it shows the empty pipeline with each checkpoint's plain
 * sentence, so the audience sees the structure first. After a call the
 * parent reveals the checkpoints one by one (`shown`, driven by
 * useStaggeredReveal, which already honours prefers-reduced-motion and
 * "Show all"); checkpoints not revealed yet say "Checking…".
 *
 * Checkpoint names and sentences come from the catalog; if an older
 * backend sends none, the shared PIPELINE_STEPS names are used.
 */
import type { PlaygroundCallResponse, PlaygroundCheckpoint, PlaygroundLayer } from '../../api/types';
import { PIPELINE_STEPS } from '../../lib/pipeline';
import { stepFullyOff, switchedOffAtStep } from '../../lib/playgroundLayers';
import CheckpointCard, { type CheckpointPhase } from './CheckpointCard';

const STATUS_WORDS = { pass: 'passed', fail: 'stopped the call', warn: 'raised a warning', skip: 'did not run' } as const;

interface PipelineViewProps {
  checkpoints: PlaygroundCheckpoint[];
  layers: PlaygroundLayer[];
  /** Null before the first call. */
  response: PlaygroundCallResponse | null;
  /** How many checkpoints are revealed (0..8). */
  shown: number;
  /** Accessible name, e.g. "Checkpoints for call 2". */
  label?: string;
  /**
   * Announce each newly revealed checkpoint to screen readers. Off where
   * several pipelines are on screen at once (real-life cases), which
   * would otherwise all talk at the same time.
   */
  announce?: boolean;
}

export default function PipelineView({
  checkpoints,
  layers,
  response,
  shown,
  label = 'The 8 checkpoints',
  announce = true,
}: PipelineViewProps) {
  const rows: PlaygroundCheckpoint[] =
    checkpoints.length > 0
      ? [...checkpoints].sort((a, b) => a.step - b.step)
      : PIPELINE_STEPS.map((p) => ({ step: p.step, name: p.name, plain: p.summary }));

  const stepsByNumber = new Map((response?.steps ?? []).map((s) => [s.step, s]));
  const explanationsByNumber = new Map((response?.explanations ?? []).map((e) => [e.step, e.plain]));
  const disabled = response?.disabled_layers ?? [];

  // Announce only the newest revealed checkpoint, not the whole list again.
  const latest = response && shown > 0 ? rows[Math.min(shown, rows.length) - 1] : undefined;
  const latestStep = latest ? stepsByNumber.get(latest.step) : undefined;

  return (
    <>
      {announce && (
        <p className="sr-only" role="status" aria-live="polite">
          {latest ? `Checkpoint ${latest.step}, ${latest.name}: ${STATUS_WORDS[latestStep?.status ?? 'skip']}.` : ''}
        </p>
      )}
      <ol aria-label={label} className="flex flex-col gap-3">
        {rows.map((checkpoint, index) => {
          const phase: CheckpointPhase = !response ? 'idle' : index < shown ? 'revealed' : 'waiting';
          return (
            <CheckpointCard
              key={checkpoint.step}
              number={checkpoint.step}
              name={checkpoint.name}
              plain={checkpoint.plain}
              phase={phase}
              step={stepsByNumber.get(checkpoint.step)}
              explanation={explanationsByNumber.get(checkpoint.step)}
              switchedOff={switchedOffAtStep(checkpoint.step, disabled, layers)}
              fullyOff={stepFullyOff(checkpoint.step, disabled, layers)}
              last={index === rows.length - 1}
            />
          );
        })}
      </ol>
    </>
  );
}
