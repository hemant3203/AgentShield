/**
 * Playground layer switches: which protections are on for the next call,
 * and how the API's decision layers map onto those switches and onto the
 * 8 checkpoints.
 *
 * Kept outside the components so the page, the pipeline view and the
 * real-life case runner all agree on what "all on" means.
 */
import type { Layer, PlaygroundLayer, PlaygroundLayerKey } from '../api/types';
import { layerLabel } from './labels';

export type LayerState = Record<PlaygroundLayerKey, boolean>;

/** Every layer on: the starting state, and what "Turn all back on" restores. */
export const ALL_LAYERS_ON: LayerState = {
  policy: true,
  dlp: true,
  injection: true,
  taint: true,
  approvals: true,
  breaker: true,
  tool_pins: true,
};

/**
 * Keys of the layers the user switched off, in catalog order. Layers that
 * are off on the server are not included: the user cannot change them, and
 * sending them as `false` would push every call into the sandbox for no
 * reason (the real gateway already runs without them).
 */
export function offLayerKeys(layers: PlaygroundLayer[], state: LayerState): PlaygroundLayerKey[] {
  return layers.filter((layer) => !isServerOff(layer) && state[layer.key] === false).map((layer) => layer.key);
}

/** The layer is switched off in the server's settings (catalog `enabled: false`). */
export function isServerOff(layer: PlaygroundLayer): boolean {
  return layer.enabled === false;
}

/** Labels of the layers switched off on the server, in catalog order. */
export function serverOffLabels(layers: PlaygroundLayer[]): string[] {
  return layers.filter(isServerOff).map((layer) => layer.label);
}

/**
 * Which switch controls a decision `Layer` (the API's "who decided" enum).
 * The three injection layers share one switch; auth, tool, admin and none
 * cannot be switched off.
 */
const SWITCH_FOR_LAYER: Partial<Record<Layer, PlaygroundLayerKey>> = {
  breaker: 'breaker',
  policy: 'policy',
  dlp: 'dlp',
  taint: 'taint',
  approval: 'approvals',
  tool_pin: 'tool_pins',
  injection_rules: 'injection',
  injection_classifier: 'injection',
  llm_judge: 'injection',
};

/**
 * The checkpoint each decision layer acts at, as the gateway reports it
 * (backend/app/gateway/pipeline.py): taint is shown at the approval gate
 * (5), the tool pin check runs just before execution (6), the injection
 * layers guard the result (7). Only a fallback: playground responses carry
 * `would_be_step`, which older backends do not send.
 */
const CHECKPOINT_FOR_LAYER: Partial<Record<Layer, number>> = {
  auth: 1,
  breaker: 2,
  policy: 3,
  dlp: 4,
  taint: 5,
  approval: 5,
  tool_pin: 6,
  tool: 6,
  injection_rules: 7,
  injection_classifier: 7,
  llm_judge: 7,
};

export function switchForLayer(layer: Layer): PlaygroundLayerKey | null {
  return SWITCH_FOR_LAYER[layer] ?? null;
}

/**
 * Label and checkpoint for "With <label> on, this would have been blocked
 * at checkpoint <step>". Prefers the catalog's wording (the same label as
 * the switch the user turned off), falling back to the shared labels.
 */
export function describeBlockingLayer(
  layer: Layer,
  catalogLayers: PlaygroundLayer[],
): { label: string; step: number | null; switchKey: PlaygroundLayerKey | null } {
  const switchKey = switchForLayer(layer);
  const fromCatalog = switchKey ? catalogLayers.find((l) => l.key === switchKey) : undefined;
  return {
    label: fromCatalog?.label ?? layerLabel(layer),
    step: CHECKPOINT_FOR_LAYER[layer] ?? fromCatalog?.step ?? null,
    switchKey,
  };
}

/** The catalog layers that act at `step` and were switched off for a call. */
export function switchedOffAtStep(
  step: number,
  disabled: PlaygroundLayerKey[],
  catalogLayers: PlaygroundLayer[],
): PlaygroundLayer[] {
  return catalogLayers.filter((layer) => layer.step === step && disabled.includes(layer.key));
}

/** True when every catalog layer acting at `step` was switched off (and there is at least one). */
export function stepFullyOff(step: number, disabled: PlaygroundLayerKey[], catalogLayers: PlaygroundLayer[]): boolean {
  const atStep = catalogLayers.filter((layer) => layer.step === step);
  return atStep.length > 0 && atStep.every((layer) => disabled.includes(layer.key));
}
