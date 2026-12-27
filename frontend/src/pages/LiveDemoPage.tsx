/**
 * Live demo screen (/demo), for presenting AgentShield to a manager or to
 * hackathon judges. Dev/test only: the backend mounts /v1/demo/* only when
 * AGENTSHIELD_ENVIRONMENT is `dev` or `test` (api-contract.md section 8).
 *
 * The story: pick a scripted attack, launch it, and the same tool calls run
 * twice, side by side:
 * - left, "Without AgentShield": an isolated gateway with every layer off;
 * - right, "With AgentShield": the real gateway, so the run also appears in
 *   live events, session replay and approvals.
 * The left column plays first, step by step (useStaggeredReveal), then the
 * right one, so the presenter can narrate the difference.
 *
 * Below, "Try your own attack" lets anyone scan their own text with the
 * same guards (ScanCard).
 *
 * Panels live in src/components/demo/; the run orchestration in
 * src/hooks/useDemoRun.ts.
 */
import { useState } from 'react';
import { listDemoScenarios } from '../api/demo';
import type { DemoScenario } from '../api/types';
import Button from '../components/Button';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import AttackColumn from '../components/demo/AttackColumn';
import ScanCard from '../components/demo/ScanCard';
import ScenarioPicker from '../components/demo/ScenarioPicker';
import { useApi } from '../hooks/useApi';
import { useDemoRun } from '../hooks/useDemoRun';
import { useStaggeredReveal } from '../hooks/useStaggeredReveal';

export default function LiveDemoPage() {
  const scenarios = useApi(listDemoScenarios);
  const notDevMode = scenarios.error?.isNotFound === true && !scenarios.data;
  const firstScenario = scenarios.data?.[0];

  return (
    <>
      <PageHeader
        title="Live demo"
        description="The same attack runs twice: once straight to the tools, once through AgentShield."
      />

      {scenarios.loading ? (
        <Spinner label="Loading demo scenarios…" showLabel />
      ) : notDevMode ? (
        <EmptyState
          title="The live demo is switched off on this backend"
          message={
            <>
              The demo endpoints only exist when the backend runs with{' '}
              <code className="font-mono">AGENTSHIELD_ENVIRONMENT=dev</code> (or <code className="font-mono">test</code>
              ), so they can never touch a production system. Restart the backend in dev mode and reload this page.
            </>
          }
        />
      ) : scenarios.error && !scenarios.data ? (
        <ErrorState error={scenarios.error} title="Could not load the demo scenarios" onRetry={scenarios.reload} />
      ) : scenarios.data && firstScenario ? (
        <>
          <DemoStage scenarios={scenarios.data} firstScenario={firstScenario} />
          <ScanCard />
        </>
      ) : scenarios.data ? (
        <EmptyState title="No demo scenarios" message="The backend returned an empty scenario list." />
      ) : null}
    </>
  );
}

/** Scenario picker + the side-by-side run of the selected scenario. */
interface DemoStageProps {
  scenarios: DemoScenario[];
  /** Selected by default (passed separately so it is never undefined). */
  firstScenario: DemoScenario;
}

function DemoStage({ scenarios, firstScenario }: DemoStageProps) {
  const [selectedId, setSelectedId] = useState<string>(firstScenario.id);
  const selected = scenarios.find((s) => s.id === selectedId) ?? firstScenario;
  const demo = useDemoRun();
  const { state } = demo;

  const left = useStaggeredReveal({
    total: state.unprotected?.steps.length ?? 0,
    runKey: state.runId,
    active: state.unprotected !== null,
  });
  // The right column plays once the left one has finished (or failed).
  const leftSettled = left.done || state.unprotectedError !== null;
  const right = useStaggeredReveal({
    total: state.protected?.steps.length ?? 0,
    runKey: state.runId,
    active: state.protected !== null && leftSettled,
  });

  const hasRun = state.runId > 0 && state.scenarioId === selected.id;
  const playing = hasRun && (demo.running || !right.done) && state.protectedError === null;
  // Both sides answered and the right side finished playing (or failed).
  const settled = hasRun && !demo.running && (right.done || state.protectedError !== null);

  const onSelect = (id: string) => {
    if (id !== selectedId) {
      setSelectedId(id);
      demo.clear();
    }
  };
  const onLaunch = () => void demo.launch(selected.id);
  const onShowAll = () => {
    left.revealAll();
    right.revealAll();
  };

  return (
    <>
      <Card title="1. Pick an attack" description="Each scenario is a real attack pattern, scripted so it runs the same way every time.">
        <ScenarioPicker scenarios={scenarios} selectedId={selected.id} onSelect={onSelect} disabled={demo.running} />
      </Card>

      <Card
        title={`2. Launch: ${selected.title}`}
        description="Left runs with every protection switched off. Right runs through the real AgentShield gateway."
        actions={
          playing && (state.unprotected || state.protected) ? (
            <Button size="sm" onClick={onShowAll}>
              Show all
            </Button>
          ) : undefined
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            loading={demo.running}
            onClick={onLaunch}
            className="min-h-[52px] px-6 text-[17px]"
          >
            {demo.running ? 'Attack running…' : 'Launch attack'}
          </Button>
          {!hasRun && <span className="text-[13px] text-zinc-600">Runs the unprotected side first, then the protected side.</span>}
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <AttackColumn
            side="unprotected"
            result={hasRun ? state.unprotected : null}
            pending={hasRun && state.pendingSide === 'unprotected'}
            queued={false}
            error={hasRun ? state.unprotectedError : null}
            shown={left.shown}
            revealDone={left.done}
          />
          <AttackColumn
            side="protected"
            result={hasRun ? state.protected : null}
            pending={hasRun && state.pendingSide === 'protected'}
            queued={hasRun && state.pendingSide === 'unprotected'}
            error={hasRun ? state.protectedError : null}
            shown={right.shown}
            revealDone={right.done}
          />
        </div>

        {settled && (
          <div className="mt-4 flex justify-end">
            <Button onClick={onLaunch}>Run again</Button>
          </div>
        )}
      </Card>
    </>
  );
}
