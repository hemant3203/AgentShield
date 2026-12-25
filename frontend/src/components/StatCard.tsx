/**
 * StatCard: one KPI tile (label, big value, small hint line). When `to` is
 * set the whole tile is a link and the hint is shown in link blue, like the
 * "Blocked · see why →" tiles in the wireframe.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  to?: string;
}

export default function StatCard({ label, value, hint, to }: StatCardProps) {
  const body = (
    <>
      <p className="text-[13px] text-zinc-600">{label}</p>
      <p className="mt-1.5 text-[28px] font-bold leading-[34px] text-zinc-900">{value}</p>
      {hint && <p className={`mt-1 text-xs ${to ? 'text-blue-700' : 'text-zinc-600'}`}>{hint}</p>}
    </>
  );

  const className = 'block min-w-0 flex-1 basis-44 rounded-lg border border-zinc-300 bg-white px-5 py-4';

  if (to) {
    return (
      <Link to={to} className={`${className} text-zinc-900 no-underline hover:border-zinc-500 hover:text-zinc-900`}>
        {body}
      </Link>
    );
  }
  return <div className={className}>{body}</div>;
}
