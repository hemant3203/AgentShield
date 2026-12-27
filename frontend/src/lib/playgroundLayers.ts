/**
 * Playground layer switches: which protections are on for the next call.
 *
 * Kept outside the components so the page, the call history and the
 * real-life case runner all agree on what "all on" means.
 */
import type { PlaygroundLayer, PlaygroundLayerKey } from '../api/types';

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

/** Keys of the layers that are switched off, in catalog order. */
export function offLayerKeys(layers: PlaygroundLayer[], state: LayerState): PlaygroundLayerKey[] {
  return layers.filter((layer) => state[layer.key] === false).map((layer) => layer.key);
}
