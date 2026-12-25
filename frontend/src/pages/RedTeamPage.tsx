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
 *
 * The report cards live in src/components/redteam/.
 */
import { getRedTeamReport, runRedTeamSuite } from '../api/redteam';
import type { RedTeamReport } from '../api/types';
import Button from '../components/Button';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import StatCard from '../components/StatCard';
import AblationCard from '../components/redteam/AblationCard';
import CasesCard from '../components/redteam/CasesCard';
import ClassifierCard from '../components/redteam/ClassifierCard';
import SuitesCard from '../components/redteam/SuitesCard';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { downloadJson } from '../lib/download';
import { formatDateTime, formatMs, formatPercent } from '../lib/format';

/** Row names the runner uses for the baseline and the full stack (see api-contract.md). */
const BASELINE_CONFIG = 'No protection';
const FULL_CONFIG = 'Full AgentShield';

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
