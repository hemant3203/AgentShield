/**
 * PresetList: the Playground's "Real-life cases", one card per preset from
 * GET /v1/playground/presets.
 *
 * Each card tells the audience why the case matters (category, OWASP tag,
 * one real-world sentence) and what should happen with all protections on,
 * before anything runs, so the result can be judged against a promise made
 * up front. "Run case" plays its calls in a sandbox copy with every
 * protection on; when some switches are off, "Run with my switches" plays
 * them with those layers off, to show what each layer stops. "Load into
 * editor" puts the first call into the form to tweak it by hand.
 *
 * Preset texts come from the backend and may quote attacker content, so
 * they are rendered as React text only.
 */
import type { PlaygroundPreset } from '../../api/types';
import { OWASP_LABELS } from '../../lib/labels';
import { DECISION_WORDS } from '../../lib/playgroundExpected';
import Badge from '../Badge';
import Button from '../Button';

interface PresetListProps {
  presets: PlaygroundPreset[];
  /** The case being run or shown below, if any. */
  activeId: string | null;
  running: boolean;
  /** Labels of the layers switched off on the page (empty = all on: no second button). */
  offLabels: string[];
  onRun: (preset: PlaygroundPreset) => void;
  onRunWithSwitches: (preset: PlaygroundPreset) => void;
  onLoad: (preset: PlaygroundPreset) => void;
}

export default function PresetList({
  presets,
  activeId,
  running,
  offLabels,
  onRun,
  onRunWithSwitches,
  onLoad,
}: PresetListProps) {
  return (
    <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
      {presets.map((preset) => {
        const active = preset.id === activeId;
        const first = preset.calls[0];
        return (
          <li
            key={preset.id}
            className={`flex min-w-0 flex-col gap-2.5 rounded-lg bg-white p-4 ${
              active ? 'border-2 border-blue-600 p-[15px]' : 'border border-zinc-300'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-[0.04em] text-zinc-600">{preset.category}</span>
              {preset.owasp && (
                <Badge variant="outline" title={OWASP_LABELS[preset.owasp]}>
                  {preset.owasp} · {OWASP_LABELS[preset.owasp]}
                </Badge>
              )}
            </div>
            <h3 className="text-[15px] font-semibold leading-5">{preset.title}</h3>
            <p className="text-[13px] text-zinc-700">{preset.real_world}</p>
            <p className="rounded border border-dashed border-zinc-400 bg-zinc-50 px-2.5 py-1.5 text-[13px]">
              <b>Expected with all protections on:</b> {preset.expected}
            </p>
            <p className="text-[12px] text-zinc-600">
              {preset.calls.length} {preset.calls.length === 1 ? 'call' : 'calls'}:{' '}
              <span className="font-mono">
                {preset.calls
                  .map((c) => (c.expected_decision ? `${c.tool} (${DECISION_WORDS[c.expected_decision]})` : c.tool))
                  .join(' → ')}
              </span>
            </p>
            <div className="mt-auto flex flex-wrap gap-2 pt-1">
              <Button
                variant="strong"
                size="sm"
                loading={running && active}
                disabled={running || preset.calls.length === 0}
                onClick={() => onRun(preset)}
              >
                {running && active ? 'Running…' : 'Run case'}
              </Button>
              {offLabels.length > 0 && (
                <Button
                  size="sm"
                  disabled={running || preset.calls.length === 0}
                  title={`Runs with ${offLabels.join(', ')} off`}
                  onClick={() => onRunWithSwitches(preset)}
                >
                  Run with my switches ({offLabels.length} off)
                </Button>
              )}
              <Button size="sm" disabled={!first} onClick={() => onLoad(preset)}>
                Load into editor
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
