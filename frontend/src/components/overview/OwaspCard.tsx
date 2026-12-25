/**
 * OwaspCard: blocked + flagged calls per OWASP Top 10 for LLM category.
 */
import { Link } from 'react-router-dom';
import type { OverviewStats } from '../../api/types';
import { NO_VALUE } from '../../lib/format';
import { OWASP_LABELS, OWASP_ORDER } from '../../lib/labels';
import BarRow from '../BarRow';
import Card from '../Card';
import Spinner from '../Spinner';

interface OwaspCardProps {
  stats: OverviewStats | null;
  loading: boolean;
}

export default function OwaspCard({ stats, loading }: OwaspCardProps) {
  const counts = OWASP_ORDER.map((code) => ({ code, count: stats?.owasp[code] ?? 0 }));
  const max = Math.max(0, ...counts.map((c) => c.count));

  return (
    <Card title="Attacks by OWASP LLM category" className="flex-1 basis-[340px]">
      {!stats ? (
        loading ? <Spinner /> : <p className="text-[13px] text-zinc-600">{NO_VALUE}</p>
      ) : (
        <div className="flex flex-col gap-2.5 text-[13px]">
          {counts.map(({ code, count }) => (
            <BarRow key={code} layout="inline" label={`${code} ${OWASP_LABELS[code]}`} value={count} max={max} />
          ))}
        </div>
      )}
      <Link to="/redteam" className="mt-3 inline-block text-[13px]">
        See red-team results →
      </Link>
    </Card>
  );
}
