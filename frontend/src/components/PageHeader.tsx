/**
 * PageHeader: the title row at the top of every screen
 * (optional breadcrumb/eyebrow, h1, description, and actions on the right).
 * Also sets the browser tab title so history entries are distinguishable.
 */
import { useEffect, type ReactNode } from 'react';

interface PageHeaderProps {
  title: ReactNode;
  /** Plain-text title for the browser tab when `title` is not a string. */
  documentTitle?: string;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}

export default function PageHeader({ title, documentTitle, eyebrow, description, actions }: PageHeaderProps) {
  const tabTitle = documentTitle ?? (typeof title === 'string' ? title : undefined);

  useEffect(() => {
    if (tabTitle) {
      document.title = `${tabTitle} · AgentShield`;
    }
  }, [tabTitle]);

  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-[13px] text-zinc-600">{eyebrow}</p>}
        <h1 className="mt-1 break-words text-[28px] font-bold leading-[34px]">{title}</h1>
        {description && <p className="mt-1.5 text-zinc-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
