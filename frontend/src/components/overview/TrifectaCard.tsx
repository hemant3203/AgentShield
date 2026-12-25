/**
 * TrifectaCard: per agent, which of the three "lethal trifecta"
 * capabilities it holds (private data, untrusted input, a way out).
 * All three means injected text can make it leak data.
 */
import { Link } from 'react-router-dom';
import type { OverviewStats } from '../../api/types';
import { NO_VALUE } from '../../lib/format';
import Card from '../Card';
import EmptyState from '../EmptyState';
import Spinner from '../Spinner';
import TrifectaSquares from '../TrifectaSquares';

interface TrifectaCardProps {
  stats: OverviewStats | null;
  loading: boolean;
}

export default function TrifectaCard({ stats, loading }: TrifectaCardProps) {
  const rows = [...(stats?.trifecta ?? [])].sort((a, b) => b.score - a.score);

  return (
    <Card
      title="Lethal-trifecta exposure"
      description="Private data · untrusted input · a way to send data out. All three = an agent that can be hijacked to leak data."
    >
      {!stats ? (
        loading ? <Spinner /> : <p className="text-[13px] text-zinc-600">{NO_VALUE}</p>
      ) : rows.length === 0 ? (
        <EmptyState title="No agents registered" />
      ) : (
        <ul className="flex flex-col gap-2.5 text-[13px]">
          {rows.map((row) => (
            <li key={row.agent_id} className="flex items-center gap-2.5">
              <span className="flex-1 truncate">{row.agent_id}</span>
              <TrifectaSquares flags={row} />
              <span className={`w-16 text-right ${row.score >= 3 ? 'font-bold' : ''}`}>
                {row.score}/3{row.score >= 3 ? ' high' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link to="/agents" className="mt-3.5 inline-block text-[13px]">
        Reduce exposure in policies →
      </Link>
    </Card>
  );
}
