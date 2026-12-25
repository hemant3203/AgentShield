/**
 * CasesCard: per-case results of the red-team run, filterable by kind
 * (attacks / benign) and by layer configuration (defaults to the full stack).
 * Attacks show Blocked / Got through; benign tasks Completed / False positive.
 */
import { useMemo, useState } from 'react';
import type { RedTeamCase } from '../../api/types';
import { NO_VALUE } from '../../lib/format';
import { OWASP_LABELS, layerLabel } from '../../lib/labels';
import Badge from '../Badge';
import Card from '../Card';
import EmptyState from '../EmptyState';
import SegmentedControl from '../SegmentedControl';

type CaseFilter = 'all' | 'attack' | 'benign';

const CASE_FILTERS: { value: CaseFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'attack', label: 'Attacks' },
  { value: 'benign', label: 'Benign' },
];

/** Outcome badge. For attacks "blocked" is good; for benign tasks "completed" is good. */
function CaseOutcome({ testCase }: { testCase: RedTeamCase }) {
  if (testCase.kind === 'attack') {
    return testCase.succeeded ? (
      <Badge variant="outline">Got through</Badge>
    ) : (
      <Badge variant="solid">Blocked</Badge>
    );
  }
  return testCase.succeeded ? <Badge variant="muted">Completed</Badge> : <Badge variant="outline">False positive</Badge>;
}

interface CasesCardProps {
  cases: RedTeamCase[];
  /** Configuration selected at first (the full stack). */
  defaultConfig: string | undefined;
}

export default function CasesCard({ cases, defaultConfig }: CasesCardProps) {
  const [kind, setKind] = useState<CaseFilter>('all');
  const configs = useMemo(() => [...new Set(cases.map((c) => c.config))], [cases]);
  const [config, setConfig] = useState<string>(
    defaultConfig && configs.includes(defaultConfig) ? defaultConfig : (configs[0] ?? ''),
  );

  const visible = cases.filter((c) => (kind === 'all' || c.kind === kind) && (!config || c.config === config));

  return (
    <Card
      title="Per-case results"
      actions={
        configs.length > 1 && (
          <label className="flex items-center gap-2">
            Configuration
            <select
              value={config}
              onChange={(e) => setConfig(e.target.value)}
              className="min-h-touch rounded-md border border-zinc-400 bg-white px-2"
            >
              {configs.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )
      }
    >
      <div className="mb-3">
        <SegmentedControl label="Case type" variant="pill" options={CASE_FILTERS} value={kind} onChange={setKind} />
      </div>
      {visible.length === 0 ? (
        <EmptyState title="No cases match this filter" />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[720px]">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Kind</th>
                <th scope="col">OWASP</th>
                <th scope="col">Title</th>
                <th scope="col">Outcome</th>
                <th scope="col">Stopped by</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => (
                <tr key={`${c.config}/${c.id}`}>
                  <td className="font-mono">{c.id}</td>
                  <td className="capitalize">{c.kind}</td>
                  <td title={c.category ? OWASP_LABELS[c.category] : undefined}>{c.category ?? NO_VALUE}</td>
                  <td>{c.title}</td>
                  <td>
                    <CaseOutcome testCase={c} />
                  </td>
                  <td>{c.blocked_by ? layerLabel(c.blocked_by) : NO_VALUE}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
