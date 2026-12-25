/**
 * Badge: small uppercase status label. The wireframes encode meaning with
 * shape, not colour, so badges stay readable in greyscale and for
 * colour-blind users:
 * - solid:  dark fill, the "stopped" states (BLOCKED, DENIED, FROZEN, CHANGED)
 * - outline: 1px border, "look at this" (FLAGGED)
 * - dashed: dashed border, "waiting / timed out" (PENDING, EXPIRED)
 * - muted:  light grey fill, the normal states (ALLOWED, APPROVED, ACTIVE)
 */
import type { ReactNode } from 'react';

export type BadgeVariant = 'solid' | 'outline' | 'dashed' | 'muted';

const VARIANTS: Record<BadgeVariant, string> = {
  solid: 'bg-zinc-900 px-2 py-0.5 text-white',
  outline: 'border border-zinc-900 px-[7px] py-px',
  dashed: 'border border-dashed border-zinc-900 px-[7px] py-px',
  muted: 'bg-zinc-200 px-2 py-0.5 text-zinc-900',
};

interface BadgeProps {
  variant: BadgeVariant;
  children: ReactNode;
  title?: string;
}

export default function Badge({ variant, children, title }: BadgeProps) {
  return (
    <span
      title={title}
      className={`inline-block whitespace-nowrap rounded text-[11px] font-bold uppercase tracking-[0.04em] ${VARIANTS[variant]}`}
    >
      {children}
    </span>
  );
}
