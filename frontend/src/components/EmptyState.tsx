/**
 * EmptyState: shown when a request succeeded but there is nothing to show
 * yet (no events, no report). Dashed border = "nothing here yet", in line
 * with the dashed "waiting" style used elsewhere.
 */
import type { ReactNode } from 'react';

interface EmptyStateProps {
  title: string;
  message?: ReactNode;
  action?: ReactNode;
}

export default function EmptyState({ title, message, action }: EmptyStateProps) {
  return (
    <div className="rounded-md border border-dashed border-zinc-400 px-4 py-6 text-center">
      <p className="font-semibold">{title}</p>
      {message && <p className="mt-1 text-[13px] text-zinc-600">{message}</p>}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}
