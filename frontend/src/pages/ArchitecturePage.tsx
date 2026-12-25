/**
 * Architecture screen (/architecture): how one tool call flows through the
 * gateway's 8 steps, drawn with Tailwind (no diagram library).
 *
 * Wide screens: a 3-column CSS grid. The middle column is the gateway (a
 * dashed backdrop with steps 1-8 and arrows); the side columns hold the
 * systems each step talks to, placed on the same grid row as their step
 * (Policies next to step 3, Human approval next to step 5, ...).
 * Narrow screens: the same elements stack in reading order, with each side
 * system directly under the step that uses it.
 *
 * Names in blue link to the dashboard screen that shows that part live.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Card from '../components/Card';
import PageHeader from '../components/PageHeader';
import { PIPELINE_STEPS, type PipelineStep } from '../lib/pipeline';

/**
 * Grid placement per step (lg and up). Steps occupy rows 2-9 of column 2;
 * Tailwind needs the full class names written out so they survive purging.
 */
const STEP_ROW: Record<number, string> = {
  1: 'lg:row-start-2',
  2: 'lg:row-start-3',
  3: 'lg:row-start-4',
  4: 'lg:row-start-5',
  5: 'lg:row-start-6',
  6: 'lg:row-start-7',
  7: 'lg:row-start-8',
  8: 'lg:row-start-9',
};

function step(n: number): PipelineStep {
  const found = PIPELINE_STEPS.find((s) => s.step === n);
  if (!found) {
    throw new Error(`Unknown pipeline step ${n}`);
  }
  return found;
}

/** Optional link: plain bold text when `to` is missing. */
function Name({ to, children }: { to?: string; children: ReactNode }) {
  return to ? (
    <Link to={to} className="font-bold">
      {children}
    </Link>
  ) : (
    <b>{children}</b>
  );
}

function StepBox({ n }: { n: number }) {
  const s = step(n);
  return (
    <div className={`relative z-10 flex flex-col items-center lg:col-start-2 ${STEP_ROW[n]}`}>
      <div className="w-full rounded-lg border border-zinc-900 bg-white px-3 py-2 text-center">
        <Name to={s.to}>
          {s.step} · {s.name}
        </Name>
        <br />
        <span className="text-[13px] text-zinc-600">{s.summary}</span>
      </div>
      {/* Arrow to the next step (the last step points to the result box). */}
      <span aria-hidden="true" className="py-1 text-zinc-600">
        ↓
      </span>
    </div>
  );
}

interface SideBoxProps {
  title: ReactNode;
  children: ReactNode;
  /** Grid placement classes for wide screens. */
  place: string;
  /** Arrow + label that describes the connection to the gateway step. */
  connector: string;
  dashed?: boolean;
}

function SideBox({ title, children, place, connector, dashed = false }: SideBoxProps) {
  return (
    <div className={`relative z-10 self-start ${place}`}>
      <div
        className={`rounded-lg bg-white px-3 py-2 text-center ${
          dashed ? 'border border-dashed border-zinc-600' : 'border border-zinc-400'
        }`}
      >
        {title}
        <br />
        <span className="text-[13px] text-zinc-600">{children}</span>
      </div>
      <p className="mt-1 text-center text-xs text-zinc-600">{connector}</p>
    </div>
  );
}

export default function ArchitecturePage() {
  return (
    <>
      <PageHeader
        title="How one tool call flows through AgentShield"
        documentTitle="Architecture"
        description="Every call passes all 8 steps. The agent never talks to a tool directly and never holds its credentials."
      />

      <div
        className="relative grid grid-cols-1 gap-x-12 gap-y-3 rounded-lg border border-zinc-300 bg-zinc-50 p-4 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)_minmax(0,1fr)]"
        role="group"
        aria-label="AgentShield request pipeline"
      >
        {/* Gateway backdrop: spans the 8 step rows of the middle column. */}
        <div
          aria-hidden="true"
          className="hidden rounded-xl border border-dashed border-zinc-500 bg-zinc-200 lg:col-start-2 lg:row-start-2 lg:row-end-10 lg:-mx-4 lg:-my-2 lg:block"
        />

        {/* Row 1: the model, the agent, and the red-team suite that attacks it. */}
        <SideBox
          place="lg:col-start-1 lg:row-start-1"
          title={<b>LLM</b>}
          connector="decides which tool to call →"
        >
          Claude / Gemini / local model
        </SideBox>
        <div className="relative z-10 flex flex-col items-center lg:col-start-2 lg:row-start-1">
          <div className="w-full rounded-lg border-2 border-zinc-900 bg-white px-3 py-2 text-center">
            <b>AI agent</b>
            <br />
            <span className="text-[13px] text-zinc-600">e.g. support-bot asks to call a tool</span>
          </div>
          <span aria-hidden="true" className="py-1 text-zinc-600">
            ↓
          </span>
          <p className="text-xs font-bold tracking-[0.08em] text-zinc-700">THE GATEWAY</p>
        </div>
        <SideBox
          place="lg:col-start-3 lg:row-start-1"
          dashed
          title={<Name to="/redteam">Red-team suite</Name>}
          connector="← plays the attacker against the agent"
        >
          attack + benign cases, one run per layer
        </SideBox>

        <StepBox n={1} />
        <StepBox n={2} />
        <SideBox
          place="lg:col-start-1 lg:row-start-3"
          title={<b>In-process state</b>}
          connector="breaker state, rate limits →"
        >
          memory today · Redis planned
        </SideBox>
        <StepBox n={3} />
        <SideBox
          place="lg:col-start-1 lg:row-start-4"
          title={<Name to="/agents">Policies</Name>}
          connector="one YAML policy per agent →"
        >
          versioned, default-deny
        </SideBox>
        <StepBox n={4} />
        <StepBox n={5} />
        <SideBox
          place="lg:col-start-1 lg:row-start-6"
          title={<Name to="/approvals">Human approval</Name>}
          connector="⇄ ask a person · approve or deny"
        >
          dashboard today · Slack planned
        </SideBox>
        <StepBox n={6} />
        <SideBox
          place="lg:col-start-3 lg:row-start-7 lg:row-span-2"
          title={<b>Tools / MCP servers</b>}
          connector="← untrusted output goes back through step 7"
        >
          CRM · email · refunds · tickets · web. Untrusted content (emails, web pages, tickets) enters here. Tool
          descriptions are pinned against rug pulls.
        </SideBox>
        <StepBox n={7} />
        <StepBox n={8} />
        <SideBox
          place="lg:col-start-1 lg:row-start-9"
          title={<b>PostgreSQL / SQLite</b>}
          connector="audit chain, approvals, agents →"
        >
          SHA-256 hash chain, tamper-evident
        </SideBox>
        <SideBox
          place="lg:col-start-3 lg:row-start-9"
          title={<Name to="/">Dashboard</Name>}
          connector="← events, replay, approvals"
        >
          this app
        </SideBox>

        <div className="relative z-10 lg:col-start-2 lg:row-start-10">
          <div className="rounded-lg border-2 border-zinc-900 bg-white px-3 py-2 text-center">
            <Name to="/sessions">Agent receives result</Name>
            <br />
            <span className="text-[13px] text-zinc-600">
              wrapped in &lt;untrusted_data&gt; so the model treats it as data, not instructions
            </span>
          </div>
        </div>
      </div>

      <Card title="Beyond the 8 steps">
        <ul className="grid grid-cols-1 gap-3 text-[13px] md:grid-cols-2">
          <li>
            <b>Session taint tracking.</b> Once a result in a session is flagged as injection, outbound tools in that
            session need approval. <Link to="/sessions">See it in a replay →</Link>
          </li>
          <li>
            <b>Lethal-trifecta analyser.</b> Flags agents that hold private data, untrusted input and a way out at the
            same time. <Link to="/">Overview →</Link>
          </li>
          <li>
            <b>Tool-description pinning.</b> A changed MCP tool description blocks the tool until re-approved.{' '}
            <Link to="/agents">Tool pins →</Link>
          </li>
          <li>
            <b>Policy simulator.</b> Dry-run a call against a policy before saving it.{' '}
            <Link to="/agents">Simulator →</Link>
          </li>
          <li>
            <b>Monitor mode.</b> Record what would have been blocked without blocking, for a safe roll-out (shown as
            Mode in the sidebar).
          </li>
          <li>
            <b>Ablation runner.</b> The red-team suite runs once per layer set and reports ASR, utility, FPR and p95.{' '}
            <Link to="/redteam">Results →</Link>
          </li>
        </ul>
      </Card>

      <p className="text-xs text-zinc-600">Blue names open the screen that shows that step live.</p>
    </>
  );
}
