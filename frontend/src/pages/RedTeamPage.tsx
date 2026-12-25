/**
 * Red-team & evaluation screen (/redteam).
 *
 * "Measured, not claimed": every number here comes from the latest report
 * produced by the backend's red-team runner (GET /v1/redteam/report). The
 * runner plays every attack and benign case once per layer configuration
 * (the ablation), so we can show what each layer adds.
 *
 * Rules for this screen:
 * - Never show invented numbers. No report yet (404) -> an empty state
 *   with a "Run suite now" button. Benchmarks we have not run (AgentDojo,
 *   InjecAgent, Prompt Guard, our fine-tuned classifier) are marked
 *   "planned" / "not run yet" with "__" placeholders, as in the wireframe.
 * - KPIs compare the "No protection" row with the "Full AgentShield" row.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getRedTeamReport, runRedTeamSuite } from '../api/redteam';
import type { AblationRow, ClassifierRow, RedTeamCase, RedTeamReport } from '../api/types';
import Badge from '../components/Badge';
import Button from '../components/Button';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import SegmentedControl from '../components/SegmentedControl';
import Spinner from '../components/Spinner';
import StatCard from '../components/StatCard';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { downloadJson } from '../lib/download';
import { NO_VALUE, formatDateTime, formatMs, formatPercent } from '../lib/format';
import { OWASP_LABELS, layerLabel } from '../lib/labels';

/** Row names the runner uses for the baseline and the full stack (see api-contract.md). */
const BASELINE_CONFIG = 'No protection';
const FULL_CONFIG = 'Full AgentShield';

/** Placeholder shown for metrics we have not measured yet (wireframe convention). */
const NOT_RUN = '__';

/** Classifiers on the roadmap; shown as "not run yet" until the report contains them. */
const PLANNED_CLASSIFIERS = ['Prompt Guard (baseline)', 'Our fine-tuned model'];

type CaseFilter = 'all' | 'attack' | 'benign';

export default function RedTeamPage() {
  const report = useApi(getRedTeamReport);
  const run = useAction(runRedTeamSuite);

  const onRun = async () => {
    const result = await run.run();
    if (result) {
      report.setData(result);
    }
  };

  const data = report.data;
  const noReportYet = report.error?.isNotFound === true && !data;

  return (
    <>
      <PageHeader
        title="Red-team & evaluation"
        description="Measured, not claimed. The same attacks and benign tasks run against each layer configuration."
        eyebrow={data ? `Report generated ${formatDateTime(data.generated_at)}` : undefined}
        actions={
          <>
            <Button
              disabled={!data}
              onClick={() => data && downloadJson(`agentshield-redteam-${data.generated_at.slice(0, 10)}.json`, data)}
            >
              Download report
            </Button>
            <Button variant="primary" loading={run.pending} onClick={() => void onRun()}>
              {run.pending ? 'Running suite…' : 'Run suite now'}
            </Button>
          </>
        }
      />

      {run.pending && (
        <p role="status" className="text-[13px] text-zinc-600">
          Running every case once per configuration in an isolated in-memory gateway. This takes a few seconds.
        </p>
      )}
      {run.error && <ErrorState error={run.error} title="The suite did not finish" />}

      {report.loading ? (
        <Spinner label="Loading the latest report…" showLabel />
      ) : noReportYet ? (
        <EmptyState
          title="No red-team report yet"
          message="Run the suite to measure attack success rate, utility, false positives and latency for each layer."
          action={
            <Button variant="primary" loading={run.pending} onClick={() => void onRun()}>
              Run suite now
            </Button>
          }
        />
      ) : report.error && !data ? (
        <ErrorState error={report.error} title="Could not load the report" onRetry={report.reload} />
      ) : data ? (
        <ReportView report={data} />
      ) : null}
    </>
  );
}

function ReportView({ report }: { report: RedTeamReport }) {
  const baseline = report.configurations.find((c) => c.name === BASELINE_CONFIG);
  // Fall back to the last row (the runner adds layers row by row).
  const full = report.configurations.find((c) => c.name === FULL_CONFIG) ?? report.configurations[report.configurations.length - 1];

  return (
    <>
      <div className="flex flex-wrap gap-4">
        <StatCard
          label="Attack success rate"
          value={
            <>
              {formatPercent(baseline?.asr)} <span className="text-base font-normal text-zinc-600">→</span>{' '}
              {formatPercent(full?.asr)}
            </>
          }
          hint="without → with AgentShield (lower is better)"
        />
        <StatCard label="Task utility" value={formatPercent(full?.utility)} hint="benign tasks still done" />
        <StatCard label="False positives" value={formatPercent(full?.fpr)} hint="safe calls wrongly blocked" />
        <StatCard label="p95 overhead" value={formatMs(full?.p95_ms)} hint="per tool call, without LLM judge" />
      </div>

      <div className="flex flex-wrap items-start gap-6">
        <AblationCard rows={report.configurations} fullName={full?.name} />
        <SuitesCard report={report} />
      </div>

      <ClassifierCard rows={report.classifier} />

      <CasesCard cases={report.cases} defaultConfig={full?.name} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Ablation & suites
// ---------------------------------------------------------------------------

function AblationCard({ rows, fullName }: { rows: AblationRow[]; fullName: string | undefined }) {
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
              <th scope="col" className="w-[36%]">Configuration</th>
              <th scope="col" className="w-[16%] text-right">ASR ↓</th>
              <th scope="col" className="w-[16%] text-right">Utility ↑</th>
              <th scope="col" className="w-[16%] text-right">FPR ↓</th>
              <th scope="col" className="w-[16%] text-right">p95 ms ↓</th>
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

function SuitesCard({ report }: { report: RedTeamReport }) {
  return (
    <Card title="Test suites" className="flex-1 basis-[320px]">
      <ul className="flex flex-col gap-2.5 text-[13px]">
        <li className="rounded-md border border-zinc-300 px-3 py-2.5">
          <b>Custom red-team suite</b>
          <br />
          <span className="text-zinc-600">
            {report.suite.attacks} attacks · {report.suite.benign} benign tasks · mapped to OWASP LLM Top 10
          </span>
        </li>
        <li className="rounded-md border border-dashed border-zinc-400 px-3 py-2.5">
          <span className="flex items-center justify-between gap-2">
            <b>AgentDojo</b>
            <Badge variant="dashed">Planned</Badge>
          </span>
          <span className="text-zinc-600">Public benchmark · workspace, banking, travel, Slack suites</span>
        </li>
        <li className="rounded-md border border-dashed border-zinc-400 px-3 py-2.5">
          <span className="flex items-center justify-between gap-2">
            <b>InjecAgent</b>
            <Badge variant="dashed">Planned</Badge>
          </span>
          <span className="text-zinc-600">Indirect injection on tool-using agents</span>
        </li>
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Classifier comparison
// ---------------------------------------------------------------------------

function ClassifierCard({ rows }: { rows: ClassifierRow[] }) {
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

// ---------------------------------------------------------------------------
// Per-case results
// ---------------------------------------------------------------------------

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

function CasesCard({ cases, defaultConfig }: { cases: RedTeamCase[]; defaultConfig: string | undefined }) {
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
