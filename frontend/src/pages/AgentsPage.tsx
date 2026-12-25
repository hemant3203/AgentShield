/**
 * Agents & policies screen (/agents, optional ?agent=<id>).
 *
 * Top: the agent registry (owner, tier, tool count, violations in 24h,
 * lethal-trifecta score, status). Selecting a row (kept in ?agent= so the
 * replay screen can link to "Edit <agent> policy") shows below it:
 * - the agent's policy (YAML editor / visual summary) and the policy simulator
 * - tool pins (rug-pull detection) and the agent's kill switch
 * "Register agent" opens a dialog that shows the new API key once.
 *
 * The card components live in src/components/agents/.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listAgents } from '../api/agents';
import { listTools } from '../api/tools';
import type { Agent, ToolInfo } from '../api/types';
import Badge from '../components/Badge';
import Button from '../components/Button';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import KillSwitchCard from '../components/agents/KillSwitchCard';
import PolicyCard from '../components/agents/PolicyCard';
import PolicySimulator from '../components/agents/PolicySimulator';
import RegisterAgentModal from '../components/agents/RegisterAgentModal';
import ToolPinsCard from '../components/agents/ToolPinsCard';
import { useApi } from '../hooks/useApi';

const AGENTS_POLL_MS = 15_000;
const TOOLS_POLL_MS = 30_000;

export default function AgentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [registerOpen, setRegisterOpen] = useState(false);

  const agents = useApi(listAgents, { pollMs: AGENTS_POLL_MS });
  const tools = useApi(listTools, { pollMs: TOOLS_POLL_MS });
  const agentList = useMemo(() => agents.data ?? [], [agents.data]);

  const requested = searchParams.get('agent');
  const selected = agentList.find((a) => a.id === requested) ?? agentList[0];

  const selectAgent = (id: string) => setSearchParams({ agent: id }, { replace: true });

  /** Put a changed (frozen, unfrozen) or newly registered agent into the list without a refetch. */
  const replaceAgent = (updated: Agent) => {
    const exists = agentList.some((a) => a.id === updated.id);
    agents.setData(exists ? agentList.map((a) => (a.id === updated.id ? updated : a)) : [...agentList, updated]);
  };

  const replaceTool = (updated: ToolInfo) => {
    tools.setData((tools.data ?? []).map((t) => (t.name === updated.name ? updated : t)));
  };

  // Simulator options: the agent's own tools first, then every other registered tool
  // (useful to check that a tool outside allow_tools is really denied).
  const simulatorTools = useMemo(() => {
    if (!selected) return [];
    const others = (tools.data ?? []).map((t) => t.name).filter((name) => !selected.tools.includes(name));
    return [...selected.tools, ...others.sort()];
  }, [selected, tools.data]);

  return (
    <>
      <PageHeader
        title="Agents & policies"
        description="Every agent has an owner, a risk tier and a default-deny policy."
        actions={
          <Button variant="primary" onClick={() => setRegisterOpen(true)}>
            Register agent
          </Button>
        }
      />

      <RegisterAgentModal
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        onRegistered={(agent) => {
          replaceAgent(agent);
          selectAgent(agent.id);
        }}
      />

      <Card title="Agent registry">
        {agents.loading ? (
          <Spinner label="Loading agents…" showLabel />
        ) : agents.error && !agents.data ? (
          <ErrorState error={agents.error} title="Could not load agents" onRetry={agents.reload} />
        ) : agentList.length === 0 ? (
          <EmptyState
            title="No agents registered"
            message="Register an agent to get its API key."
            action={
              <Button variant="primary" onClick={() => setRegisterOpen(true)}>
                Register agent
              </Button>
            }
          />
        ) : (
          <AgentTable agents={agentList} selectedId={selected?.id} onSelect={selectAgent} />
        )}
      </Card>

      {selected && (
        <div className="flex flex-wrap items-start gap-6">
          <div className="flex min-w-0 flex-1 grow-[999] basis-[460px] flex-col gap-6">
            <PolicyCard agentId={selected.id} onSaved={() => void agents.refresh()} />
            {simulatorTools.length > 0 && (
              // key: start with a fresh form for each agent.
              <PolicySimulator key={selected.id} agentId={selected.id} tools={simulatorTools} />
            )}
          </div>
          <div className="flex min-w-0 flex-1 basis-[340px] flex-col gap-6">
            {tools.error && !tools.data ? (
              <ErrorState error={tools.error} title="Could not load tools" onRetry={tools.reload} />
            ) : (
              <ToolPinsCard tools={tools.data ?? []} onPinned={replaceTool} />
            )}
            <KillSwitchCard agent={selected} onChanged={replaceAgent} />
          </div>
        </div>
      )}
    </>
  );
}

interface AgentTableProps {
  agents: Agent[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}

function AgentTable({ agents, selectedId, onSelect }: AgentTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table min-w-[720px]">
        <caption className="sr-only">Registered agents. Choose an agent to see its policy.</caption>
        <thead>
          <tr>
            <th scope="col" className="w-[17%]">Agent</th>
            <th scope="col" className="w-[15%]">Owner</th>
            <th scope="col" className="w-[8%]">Tier</th>
            <th scope="col" className="w-[9%]">Tools</th>
            <th scope="col" className="w-[14%]">Violations 24h</th>
            <th scope="col" className="w-[11%]">Trifecta</th>
            <th scope="col" className="w-[13%]">Status</th>
            <th scope="col" className="w-[13%]">
              <span className="sr-only">Links</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => {
            const isSelected = agent.id === selectedId;
            const cell = isSelected ? 'bg-zinc-100' : '';
            const frozen = agent.status === 'frozen';
            return (
              <tr key={agent.id}>
                <th scope="row" className={`text-left ${cell}`}>
                  <button
                    type="button"
                    onClick={() => onSelect(agent.id)}
                    aria-pressed={isSelected}
                    className="min-h-touch -my-3 text-left font-semibold hover:text-blue-700"
                    title={`Show ${agent.name}'s policy`}
                  >
                    {agent.id}
                  </button>
                </th>
                <td className={cell}>{agent.owner}</td>
                <td className={cell}>{agent.tier}</td>
                <td className={cell}>{agent.tools.length}</td>
                <td className={`${cell} ${agent.violations_24h > 0 ? 'font-bold' : ''}`}>{agent.violations_24h}</td>
                <td className={`${cell} ${agent.trifecta.score >= 3 ? 'font-bold' : ''}`}>{agent.trifecta.score}/3</td>
                <td className={cell}>
                  <Badge variant={frozen ? 'solid' : 'muted'} title={agent.frozen_reason ?? undefined}>
                    {agent.status}
                  </Badge>
                </td>
                <td className={cell}>
                  {agent.last_session_id ? (
                    <Link to={`/sessions/${encodeURIComponent(agent.last_session_id)}`}>
                      {frozen ? 'Review session' : 'Last session'}
                    </Link>
                  ) : (
                    <span className="text-zinc-600">No sessions</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
