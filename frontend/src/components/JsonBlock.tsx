/**
 * JsonBlock: monospace, scrollable block for tool arguments and tool results.
 *
 * Strings are shown as-is, everything else as pretty JSON (see
 * toDisplayText). Content is always rendered as React text, never as HTML:
 * tool results are untrusted (they may contain injected markup or
 * instructions), so they must not be interpreted by the browser.
 */
import { toDisplayText } from '../lib/format';

interface JsonBlockProps {
  value: unknown;
  /** Cut very long values (e.g. a whole web page) to this many characters. */
  maxLength?: number;
  /** Tailwind max-height class; the block scrolls beyond it. */
  maxHeightClass?: string;
  /** Dashed border = untrusted content (flagged tool results). */
  untrusted?: boolean;
  className?: string;
}

export default function JsonBlock({
  value,
  maxLength,
  maxHeightClass = 'max-h-64',
  untrusted = false,
  className = '',
}: JsonBlockProps) {
  return (
    <pre
      className={`${maxHeightClass} overflow-auto whitespace-pre-wrap break-words rounded-md bg-zinc-100 px-3 py-2.5 font-mono text-xs leading-[18px] ${
        untrusted ? 'border border-dashed border-zinc-400' : ''
      } ${className}`}
    >
      {toDisplayText(value, maxLength)}
    </pre>
  );
}
