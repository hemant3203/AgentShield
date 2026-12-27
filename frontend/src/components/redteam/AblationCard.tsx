/**
 * AblationCard: the ablation table. Same attacks and benign tasks, one more
 * defense layer per row; the full stack is highlighted.
 *
 * "Held" is shown next to ASR on purpose: an attack held for approval did not
 * succeed, but only a human saying "no" stops it, so hiding that number would
 * overstate what the automatic layers achieve.
 */
import { Link } from 'react-router-dom';
import type { AblationRow } from '../../api/types';
import { formatPercent } from '../../lib/format';
import Card from '../Card';

interface AblationCardProps {
  rows: AblationRow[];
  /** Name of the row to highlight (the full stack). */
  fullName: string | undefined;
}

export default function AblationCard({ rows, fullName }: AblationCardProps) {
  return (
    <Card
      title="What each layer adds (ablation)"
      className="flex-1 grow-[999] basis-[460px]"
      description={
        <>
          Same attacks and benign tasks, one more defense layer per row. <Link to="/architecture">See the layers</Link>
        </>
      }
    >
      <div className="overflow-x-auto">
        <table className="data-table min-w-[520px]">
          <thead>
            <tr>
              <th scope="col" className="w-[30%]">Configuration</th>
              <th scope="col" className="w-[14%] text-right">ASR ↓</th>
              <th scope="col" className="w-[14%] text-right" title="Attacks stopped only because they wait for a human approver">
                Held for human
              </th>
              <th scope="col" className="w-[14%] text-right">Utility ↑</th>
              <th scope="col" className="w-[14%] text-right">FPR ↓</th>
              <th scope="col" className="w-[14%] text-right">p95 ms ↓</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const highlight = row.name === fullName ? 'bg-zinc-100 font-bold' : '';
              return (
                <tr key={row.name}>
                  <th scope="row" className={`text-left ${highlight || 'font-normal'}`}>
                    {row.name}
                  </th>
                  <td className={`text-right ${highlight}`}>{formatPercent(row.asr)}</td>
                  <td className={`text-right ${highlight}`}>{formatPercent(row.held)}</td>
                  <td className={`text-right ${highlight}`}>{formatPercent(row.utility)}</td>
                  <td className={`text-right ${highlight}`}>{formatPercent(row.fpr)}</td>
                  <td className={`text-right ${highlight}`}>{row.p95_ms.toFixed(1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
