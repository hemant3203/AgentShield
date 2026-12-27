/**
 * ScenarioPicker: one selectable card per scripted attack
 * (GET /v1/demo/scenarios). Each card tells the story in one paragraph and
 * shows what the attacker hid, so the audience knows what to look for
 * before the attack runs.
 *
 * The cards are toggle buttons (aria-pressed) rather than radios: each one
 * holds several paragraphs, which a radio label does not read well.
 * `attack` is untrusted-looking text (it quotes HTML), so it is rendered as
 * plain monospace text, never as markup.
 */
import type { DemoScenario } from '../../api/types';
import { OWASP_LABELS } from '../../lib/labels';
import Badge from '../Badge';

interface ScenarioPickerProps {
  scenarios: DemoScenario[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Disable switching while an attack is running. */
  disabled?: boolean;
}

export default function ScenarioPicker({ scenarios, selectedId, onSelect, disabled = false }: ScenarioPickerProps) {
  return (
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
      {scenarios.map((scenario) => {
        const selected = scenario.id === selectedId;
        return (
          <button
            key={scenario.id}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onSelect(scenario.id)}
            className={`flex min-w-0 flex-col gap-2.5 rounded-lg bg-white p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              selected ? 'border-2 border-blue-600 p-[15px]' : 'border border-zinc-300 hover:border-zinc-500'
            }`}
          >
            <span className="flex flex-wrap items-center gap-2">
              {scenario.owasp && (
                <Badge variant="outline" title={OWASP_LABELS[scenario.owasp]}>
                  {scenario.owasp} · {OWASP_LABELS[scenario.owasp]}
                </Badge>
              )}
              <span className="font-mono text-[12px] text-zinc-600">{scenario.agent_id}</span>
              {selected && <span className="ml-auto text-[12px] font-semibold text-blue-700">Selected</span>}
            </span>
            <span className="text-[15px] font-semibold leading-5">{scenario.title}</span>
            <span className="text-[13px] text-zinc-700">{scenario.story}</span>
            <span className="mt-auto flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-zinc-600">What the attacker hid</span>
              <span className="whitespace-pre-wrap break-words rounded border border-dashed border-zinc-400 bg-zinc-50 px-2 py-1.5 font-mono text-[12px] text-zinc-800">
                {scenario.attack}
              </span>
            </span>
            <span className="text-[12px] text-zinc-600">
              {scenario.steps} scripted tool {scenario.steps === 1 ? 'call' : 'calls'}
            </span>
          </button>
        );
      })}
    </div>
  );
}
