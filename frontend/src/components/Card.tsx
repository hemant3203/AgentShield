/**
 * Card: the white, bordered panel every dashboard section sits in
 * (white background, zinc-300 border, rounded-lg, 20px padding).
 * Renders a <section> with an <h2> so each card is a navigable landmark
 * for screen-reader users.
 */
import type { ReactNode } from 'react';

interface CardProps {
  title?: ReactNode;
  /** Muted line under the title. */
  description?: ReactNode;
  /** Buttons/links shown on the right of the title row. */
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Accessible name when there is no visible title. */
  ariaLabel?: string;
}

export default function Card({ title, description, actions, children, className = '', ariaLabel }: CardProps) {
  return (
    <section aria-label={ariaLabel} className={`min-w-0 rounded-lg border border-zinc-300 bg-white p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-[17px] font-semibold leading-6">{title}</h2>}
          {actions && <div className="flex flex-wrap items-center gap-3 text-[13px]">{actions}</div>}
        </div>
      )}
      {description && <p className="-mt-2 mb-3 text-[13px] text-zinc-600">{description}</p>}
      {children}
    </section>
  );
}
