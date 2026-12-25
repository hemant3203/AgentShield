/**
 * SuitesCard: which test suites exist. Only the custom suite has run (its
 * counts come from the report); public benchmarks are marked "Planned".
 */
import type { RedTeamReport } from '../../api/types';
import Badge from '../Badge';
import Card from '../Card';

export default function SuitesCard({ report }: { report: RedTeamReport }) {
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
