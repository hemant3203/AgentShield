/**
 * TimelineCard: one numbered step of a session replay.
 *
 * Shows the call as a one-liner (send_email(to="...")), its decision badge,
 * reason and time. Blocked steps get a 2px dark border so the moment an
 * attack was stopped stands out. Flagged results preview the untrusted
 * content that triggered the injection guard, when the backend sends it
 * (rendered as text only, never as HTML).
 *
 * The whole card is one button: clicking it selects the step.
 */
import type { AuditEvent } from '../../api/types';
import { describeEvent } from '../../lib/auditEvent';
import { formatCall, formatScore, formatTime } from '../../lib/format';
import DecisionBadge from '../DecisionBadge';
import JsonBlock from '../JsonBlock';

/** Long results (whole web pages) are cut in the timeline; Export JSON has them in full. */
const PREVIEW_MAX_CHARS = 600;

interface TimelineCardProps {
  event: AuditEvent;
  index: number;
  selected: boolean;
  onSelect: () => void;
}

export default function TimelineCard({ event, index, selected, onSelect }: TimelineCardProps) {
  const blocked = event.decision === 'blocked';
  const flagged = event.decision === 'flagged';
  const hasPreview = flagged && event.result !== null && event.result !== undefined;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex w-full gap-3.5 rounded-lg bg-white text-left ${
        // Blocked: 2px dark border (1px less padding keeps the size equal).
        blocked ? 'border-2 border-zinc-900 px-[15px] py-[13px]' : 'border border-zinc-300 px-4 py-3.5'
      } ${selected ? 'ring-2 ring-blue-600 ring-offset-2 ring-offset-zinc-100' : 'hover:border-zinc-500'}`}
    >
      <span
        aria-hidden="true"
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
          blocked ? 'bg-zinc-900 text-white' : 'bg-zinc-200'
        }`}
      >
        {index + 1}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2.5">
          <span className="sr-only">Step {index + 1}: </span>
          <b className="break-all font-mono">{formatCall(event.tool, event.arguments)}</b>
          <DecisionBadge decision={event.decision} />
          <span className="ml-auto text-xs text-zinc-600">{formatTime(event.timestamp)}</span>
        </span>
        <span className="mt-1 block text-[13px] text-zinc-600">
          {describeEvent(event)}
          {flagged && event.injection_score !== null && (
            <> · injection score {formatScore(event.injection_score)} · result wrapped as untrusted data</>
          )}
        </span>
        {hasPreview && (
          <JsonBlock value={event.result} maxLength={PREVIEW_MAX_CHARS} untrusted className="mt-2" />
        )}
      </span>
    </button>
  );
}
