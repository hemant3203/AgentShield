/**
 * CallHistory: the calls made in the current Playground session, newest
 * first. Clicking one shows its pipeline and verdict again in "What
 * happened" (instantly: only new calls are animated).
 *
 * Each row: call number, time, agent, the call as a one-liner, the
 * decision badge and a "sandbox" tag for calls that ran with protections
 * off. Arguments are user text and rendered as React text only.
 */
import type { HistoryEntry } from '../../hooks/usePlaygroundSession';
import { formatCall, formatTime } from '../../lib/format';
import DecisionBadge from '../DecisionBadge';

interface CallHistoryProps {
  history: HistoryEntry[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}

export default function CallHistory({ history, selectedId, onSelect }: CallHistoryProps) {
  if (history.length === 0) {
    return <p className="text-[13px] text-zinc-600">No calls in this session yet. Your calls will be listed here.</p>;
  }

  return (
    <ol className="flex flex-col gap-2">
      {history.map((entry) => {
        const selected = entry.id === selectedId;
        return (
          <li key={entry.id}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(entry.id)}
              className={`flex min-h-touch w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2 text-left ${
                selected ? 'border-2 border-blue-600 px-[11px] py-[7px]' : 'border border-zinc-300 hover:bg-zinc-50'
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] text-zinc-500">
                  #{entry.id} · {formatTime(entry.at)} · <span className="font-mono">{entry.call.agent_id}</span>
                </span>
                <span className="block break-words font-mono text-[12px]">
                  {formatCall(entry.call.tool, entry.call.arguments, 80)}
                </span>
              </span>
              {entry.response.isolated && (
                <span className="rounded border border-dashed border-zinc-500 px-1.5 text-[11px] font-semibold uppercase text-zinc-600">
                  sandbox
                </span>
              )}
              <DecisionBadge decision={entry.response.decision} />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
