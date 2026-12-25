/**
 * TrifectaSquares: three small squares for the "lethal trifecta"
 * (private data · untrusted input · external communication). A filled square
 * means the agent has that capability; an outlined square means it does not.
 * An agent with all three can be hijacked by injected text to leak data.
 */
import type { TrifectaFlags } from '../api/types';

const PARTS: { key: keyof Omit<TrifectaFlags, 'score'>; label: string }[] = [
  { key: 'private_data', label: 'private data' },
  { key: 'untrusted_input', label: 'untrusted input' },
  { key: 'external_comm', label: 'external communication' },
];

export default function TrifectaSquares({ flags }: { flags: TrifectaFlags }) {
  const held = PARTS.filter((p) => flags[p.key]).map((p) => p.label);
  const summary = held.length > 0 ? `Has ${held.join(', ')}` : 'Has none of the three';

  return (
    <span className="flex gap-1" role="img" aria-label={summary} title={summary}>
      {PARTS.map((part) => (
        <span
          key={part.key}
          className={`h-3.5 w-3.5 ${flags[part.key] ? 'bg-zinc-900' : 'border-2 border-zinc-900'}`}
        />
      ))}
    </span>
  );
}
