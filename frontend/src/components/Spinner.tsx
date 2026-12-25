/**
 * Small animated spinner. Announces `label` to screen readers; the visual
 * ring itself is hidden from assistive tech.
 */
interface SpinnerProps {
  label?: string;
  /** Show the label next to the ring (otherwise screen-reader only). */
  showLabel?: boolean;
  className?: string;
}

export default function Spinner({ label = 'Loading…', showLabel = false, className = '' }: SpinnerProps) {
  return (
    <span role="status" className={`inline-flex items-center gap-2 text-zinc-600 ${className}`}>
      <span
        aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900"
      />
      <span className={showLabel ? 'text-[13px]' : 'sr-only'}>{label}</span>
    </span>
  );
}
