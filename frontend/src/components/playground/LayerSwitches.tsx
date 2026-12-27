/**
 * LayerSwitches: the Playground's "Protections" panel, one switch per
 * layer from the catalog (policy, DLP, injection, taint, approvals,
 * breaker, tool pins) with its plain-English sentence and checkpoint.
 *
 * Switching any layer off moves the next call into an isolated sandbox on
 * the backend (contract section 9). That is the single most important fact
 * for trust, so a banner says it in words whenever a switch is off, and
 * "Turn all back on" restores the real gateway in one click.
 *
 * A layer the server itself runs without (catalog `enabled: false`) is
 * shown off and locked, with "Switched off on the server", and named in
 * the banner: otherwise "All protections on" would be untrue.
 *
 * The switches are buttons with role="switch" / aria-checked so screen
 * readers announce "on" / "off"; the state is also written as text, so
 * colour is never the only signal.
 */
import type { PlaygroundLayer, PlaygroundLayerKey } from '../../api/types';
import { isServerOff, type LayerState, offLayerKeys, serverOffLabels } from '../../lib/playgroundLayers';
import Button from '../Button';

interface LayerSwitchesProps {
  layers: PlaygroundLayer[];
  state: LayerState;
  onChange: (key: PlaygroundLayerKey, on: boolean) => void;
  onAllOn: () => void;
  disabled?: boolean;
}

export default function LayerSwitches({ layers, state, onChange, onAllOn, disabled = false }: LayerSwitchesProps) {
  const sorted = [...layers].sort((a, b) => a.step - b.step);
  const offCount = offLayerKeys(layers, state).length;
  const serverOff = serverOffLabels(layers);
  const serverOffNote =
    serverOff.length > 0 ? (
      <p>
        <b>{serverOff.join(', ')}</b> {serverOff.length === 1 ? 'is' : 'are'} switched off on the server, so every
        call runs without {serverOff.length === 1 ? 'it' : 'them'}, on the real gateway too. Only the server&apos;s
        settings can turn {serverOff.length === 1 ? 'it' : 'them'} back on.
      </p>
    ) : null;

  return (
    <div className="flex flex-col gap-3">
      {offCount > 0 ? (
        <div role="status" className="flex flex-col gap-2 rounded-md border-2 border-amber-500 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-950">
          <p>
            <b>Some protections are off:</b> this call runs in a safe sandbox copy, the real system is not affected.
          </p>
          {serverOffNote}
          <div>
            <Button size="sm" disabled={disabled} onClick={onAllOn}>
              Turn all back on
            </Button>
          </div>
        </div>
      ) : serverOffNote ? (
        <div role="status" className="flex flex-col gap-1 rounded-md border-2 border-amber-500 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-950">
          <p>
            <b>Not every protection is on.</b> Calls go to the real gateway and appear in the audit log, Session replay
            and Approvals.
          </p>
          {serverOffNote}
        </div>
      ) : (
        <p role="status" className="rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2 text-[13px] text-zinc-700">
          <b>All protections on.</b> Calls go to the real gateway and appear in the audit log, Session replay and
          Approvals.
        </p>
      )}

      <ul className="flex flex-col divide-y divide-zinc-200">
        {sorted.map((layer) => {
          // A layer off on the server is shown off and locked: the playground
          // must never suggest a protection is active when it is not.
          const locked = isServerOff(layer);
          const on = !locked && state[layer.key] !== false;
          const labelId = `pg-layer-${layer.key}`;
          const noteId = `pg-layer-${layer.key}-server`;
          return (
            <li key={layer.key} className="flex items-start gap-3 py-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-labelledby={labelId}
                aria-describedby={locked ? noteId : undefined}
                disabled={disabled || locked}
                onClick={() => onChange(layer.key, !on)}
                // A locked (server-off) switch is a status, not a temporarily
                // unavailable control: keep it at full contrast so "off" is
                // clearly visible; only the busy state is faded.
                className={`mt-0.5 flex min-h-touch shrink-0 items-center ${
                  locked ? 'cursor-not-allowed' : 'disabled:cursor-not-allowed disabled:opacity-50'
                }`}
              >
                {/*
                  The visual track; the button itself is the 44px touch target.
                  Off is zinc-500, not a pale grey: it must stay visible against
                  the card (>= 3:1, WCAG 1.4.11) in light and dark mode.
                */}
                <span
                  aria-hidden="true"
                  className={`relative inline-block h-6 w-11 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-zinc-500'}`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left] ${on ? 'left-[22px]' : 'left-0.5'}`}
                  />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <p id={labelId} className="text-[14px] font-semibold">
                  {layer.label}{' '}
                  <span className="text-[12px] font-normal text-zinc-500">checkpoint {layer.step}</span>
                  <span className={`ml-2 text-[12px] font-bold uppercase ${on ? 'text-emerald-700' : 'text-zinc-600'}`}>
                    {on ? 'on' : 'off'}
                  </span>
                </p>
                <p className="text-[12px] text-zinc-600">{layer.plain}</p>
                {locked && (
                  <p id={noteId} className="mt-1 text-[12px] font-semibold text-zinc-700">
                    Locked: switched off on the server
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-[12px] text-zinc-500">Authentication (checkpoint 1) and the audit log (checkpoint 8) can never be switched off.</p>
    </div>
  );
}
