/**
 * ClassifierCard: injection-classifier comparison. Rows come from the
 * report; classifiers on the roadmap that the report does not contain are
 * listed as "not run yet" with "__" placeholders, never with made-up numbers.
 */
import type { ClassifierRow } from '../../api/types';
import Card from '../Card';

/** Placeholder shown for metrics we have not measured yet (wireframe convention). */
const NOT_RUN = '__';

/** Classifiers on the roadmap; shown as "not run yet" until the report contains them. */
const PLANNED_CLASSIFIERS = ['Prompt Guard (baseline)', 'Our fine-tuned model'];

export default function ClassifierCard({ rows }: { rows: ClassifierRow[] }) {
  const measured = new Set(rows.map((r) => r.model));
  const planned = PLANNED_CLASSIFIERS.filter((name) => !measured.has(name));

  return (
    <Card title="Injection classifier comparison">
      <div className="overflow-x-auto">
        <table className="data-table min-w-[480px]">
          <thead>
            <tr>
              <th scope="col" className="w-[40%]">Model</th>
              <th scope="col" className="w-[15%] text-right">Prec.</th>
              <th scope="col" className="w-[15%] text-right">Recall</th>
              <th scope="col" className="w-[15%] text-right">F1</th>
              <th scope="col" className="w-[15%] text-right">ms</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.model}>
                <th scope="row" className="text-left font-normal">
                  {row.model}
                </th>
                <td className="text-right">{row.precision.toFixed(2)}</td>
                <td className="text-right">{row.recall.toFixed(2)}</td>
                <td className="text-right">{row.f1.toFixed(2)}</td>
                <td className="text-right">{row.ms.toFixed(1)}</td>
              </tr>
            ))}
            {planned.map((name) => (
              <tr key={name} className="text-zinc-600">
                <th scope="row" className="text-left font-normal">
                  {name} <span className="text-xs">(not run yet)</span>
                </th>
                <td className="text-right">{NOT_RUN}</td>
                <td className="text-right">{NOT_RUN}</td>
                <td className="text-right">{NOT_RUN}</td>
                <td className="text-right">{NOT_RUN}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
