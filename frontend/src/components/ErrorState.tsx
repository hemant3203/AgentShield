/**
 * ErrorState: shows an ApiError with an optional retry button.
 * Uses role="alert" so screen readers announce it when it appears.
 * `compact` renders a one-line inline message (e.g. under a form).
 */
import type { ApiError } from '../api/client';
import Button from './Button';

interface ErrorStateProps {
  error: ApiError;
  title?: string;
  onRetry?: () => void;
  compact?: boolean;
}

export default function ErrorState({ error, title = 'Something went wrong', onRetry, compact = false }: ErrorStateProps) {
  if (compact) {
    return (
      <p role="alert" className="rounded-md border border-zinc-900 px-3 py-2 text-[13px]">
        <b>{title}:</b> {error.detail}
      </p>
    );
  }

  return (
    <div role="alert" className="rounded-md border-2 border-zinc-900 bg-white px-4 py-3">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-[13px] text-zinc-700">
        {error.detail}
        {error.status > 0 && <span className="text-zinc-500"> (HTTP {error.status})</span>}
      </p>
      {onRetry && (
        <Button size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
