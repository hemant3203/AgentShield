/**
 * Formatting helpers shared by every screen.
 *
 * Numbers use the en-IN locale because the demo company is Indian
 * (amounts are in rupees and 1,00,000 grouping reads naturally there).
 * Times are shown in the browser's local time zone, 24-hour clock, to match
 * the wireframes ("10:42:18").
 */

const LOCALE = 'en-IN';

const numberFormat = new Intl.NumberFormat(LOCALE);

// Up to 2 decimals (paise) and none when the amount is whole: an approver
// must see the exact amount that will be paid, never a rounded one.
const inrFormat = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const shortTimeFormat = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** Placeholder for a value we do not have. Never invent numbers. */
export const NO_VALUE = '–';

function toDate(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "12,480" */
export function formatNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? NO_VALUE : numberFormat.format(value);
}

/** "₹5,000" */
export function formatInr(value: number | null | undefined): string {
  return value === null || value === undefined ? NO_VALUE : inrFormat.format(value);
}

/** "0.3%" from a 0..100 percentage. */
export function formatPercent(value: number | null | undefined, fractionDigits = 1): string {
  if (value === null || value === undefined) {
    return NO_VALUE;
  }
  return `${value.toFixed(fractionDigits).replace(/\.0+$/, '')}%`;
}

/** "48 ms" (one decimal under 10 ms, where the difference matters). */
export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return NO_VALUE;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
}

/** Injection score 0..1 -> "0.94". */
export function formatScore(value: number | null | undefined): string {
  return value === null || value === undefined ? NO_VALUE : value.toFixed(2);
}

/** "10:42:18" */
export function formatTime(iso: string | null | undefined): string {
  const date = iso ? toDate(iso) : null;
  return date ? timeFormat.format(date) : NO_VALUE;
}

/** "10:42" */
export function formatShortTime(iso: string | null | undefined): string {
  const date = iso ? toDate(iso) : null;
  return date ? shortTimeFormat.format(date) : NO_VALUE;
}

/** "26 Dec, 10:42:18" */
export function formatDateTime(iso: string | null | undefined): string {
  const date = iso ? toDate(iso) : null;
  return date ? dateTimeFormat.format(date) : NO_VALUE;
}

/** "just now", "2 min ago", "3 h ago", "2 days ago" relative to `now` (ms). */
export function formatRelative(iso: string | null | undefined, now: number = Date.now()): string {
  const date = iso ? toDate(iso) : null;
  if (!date) {
    return NO_VALUE;
  }
  const seconds = Math.round((now - date.getTime()) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** Remaining time as "14:32" (mm:ss) or "1:05:09" (h:mm:ss); "0:00" once past. */
export function formatCountdown(msLeft: number): string {
  const total = Math.max(0, Math.floor(msLeft / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

/** "9f3a…c21e": enough of a SHA-256 to compare by eye. */
export function shortHash(hash: string | null | undefined, chars = 4): string {
  if (!hash) {
    return NO_VALUE;
  }
  if (hash.length <= chars * 2 + 1) {
    return hash;
  }
  return `${hash.slice(0, chars)}…${hash.slice(-chars)}`;
}

/**
 * A tool call as a readable one-liner, e.g. `send_email(to="attacker@evil.com")`.
 * Long calls are cut at `maxLength` characters so timeline cards stay one line.
 */
export function formatCall(tool: string, args: Record<string, unknown>, maxLength = 72): string {
  const parts = Object.entries(args).map(([key, value]) => {
    if (typeof value === 'string') return `${key}="${value}"`;
    if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') return `${key}="${value[0]}"`;
    return `${key}=${formatArgs(value, 40)}`;
  });
  const text = `${tool}(${parts.join(', ')})`;
  return text.length > maxLength ? `${text.slice(0, maxLength - 2)}…)` : text;
}

/**
 * Text for showing a JSON value (tool arguments or a tool result): strings
 * as they are (tool results are often plain text wrapped in
 * <untrusted_data>), anything else as pretty-printed JSON. Cut at
 * `maxLength` characters when given.
 */
export function toDisplayText(value: unknown, maxLength?: number): string {
  let text: string;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value, null, 2) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  return maxLength !== undefined && text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/** Compact one-line JSON for showing tool arguments, truncated to `maxLength`. */
export function formatArgs(value: unknown, maxLength = 80): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? '';
  } catch {
    text = String(value);
  }
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
