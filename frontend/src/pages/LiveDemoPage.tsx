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
 * Header actions: "Presenter mode" (larger everything, for projectors,
 * remembered in localStorage) and "Reset demo" (wipes the audit log,
 * approvals and policy edits between audiences, after a confirmation).
 *
 * Panels live in src/components/demo/; the run orchestration in
 * src/hooks/useDemoRun.ts.
 */
import { useState } from 'react';
import { demoConflictMessage, listDemoScenarios, resetDemo } from '../api/demo';
import type { DemoScenario } from '../api/types';
import Button from '../components/Button';
import Card from '../components/Card';
import ConfirmDialog from '../components/ConfirmDialog';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import AttackColumn from '../components/demo/AttackColumn';
import HowToPresent from '../components/demo/HowToPresent';
import PresenterToggle from '../components/demo/PresenterToggle';
import ScanCard from '../components/demo/ScanCard';
import ScenarioPicker from '../components/demo/ScenarioPicker';
import { useAction } from '../hooks/useAction';
import { useApi } from '../hooks/useApi';
import { useDemoRun, type UseDemoRunResult } from '../hooks/useDemoRun';
import { usePresenterMode } from '../hooks/usePresenterMode';
import { useStaggeredReveal } from '../hooks/useStaggeredReveal';
import { notifyApprovalsChanged } from '../lib/events';
import { logger } from '../lib/logger';

/**
 * Presenter mode scales this page by 125%. The dashboard sizes text in px
 * (13px, 17px...), so a rem-based font scale would not reach it; CSS `zoom`
 * scales text, badges and spacing together and only inside this page.
 */
const PRESENTER_ZOOM = 1.25;

export default function LiveDemoPage() {
  const scenarios = useApi(listDemoScenarios);
  const notDevMode = scenarios.error?.isNotFound === true && !scenarios.data;
  const firstScenario = scenarios.data?.[0];

  const [presenter, togglePresenter] = usePresenterMode();
  const [confirmReset, setConfirmReset] = useState(false);
  // Bumped after a reset: used as a React key so the stage remounts
  // (selected scenario, reveal animation) after the run is cleared.
  const [resetCount, setResetCount] = useState(0);
  const reset = useAction(resetDemo);
  // A 409 on reset (a run or another reset is still going) is shown as a
  // calm inline note in the dialog, not as "Action failed".
  const resetConflict = demoConflictMessage(reset.error);

  // The run lives here, not in DemoStage, so a run and a reset can block
  // each other: no reset while a run is in flight and no launch while a
  // reset is (the backend would answer 409 anyway).
  const demo = useDemoRun();

  const onConfirmReset = async () => {
    const result = await reset.run();
    if (result) {
      logger.info(`Live demo reset: ${result.agents} demo agents re-seeded`);
      setConfirmReset(false);
      // Forget the run the reset just deleted from the backend.
      demo.clear();
      setResetCount((n) => n + 1);
      // Approvals were wiped: update the sidebar badge now.
      notifyApprovalsChanged();
    }
  };

  return (
    <>
      <div className="flex flex-col gap-6" style={presenter ? { zoom: PRESENTER_ZOOM } : undefined}>
        <PageHeader
          title="Live demo"
          eyebrow="Dev / test only"
          description="The same attack runs twice: once straight to the tools, once through AgentShield."
          actions={
            <>
              <PresenterToggle on={presenter} onToggle={togglePresenter} />
              {scenarios.data && (
                <Button
                  variant="strong"
                  disabled={demo.running}
                  title={demo.running ? 'Wait for the attack to finish' : undefined}
                  onClick={() => {
                    reset.reset();
                    setConfirmReset(true);
                  }}
                >
                  Reset demo
                </Button>
              )}
            </>
          }
        />

        {reset.data && resetCount > 0 && (
          <p role="status" className="text-[13px] text-zinc-600">
            Demo reset: clean audit log, no approvals, {reset.data.agents} demo agents with their original policies.
          </p>
        )}

        {scenarios.loading ? (
          <Spinner label="Loading demo scenarios…" showLabel />
        ) : notDevMode ? (
          <EmptyState
            title="The live demo is switched off on this backend"
            message={
              <>
                The demo endpoints only exist when the backend runs with{' '}
                <code className="font-mono">AGENTSHIELD_ENVIRONMENT=dev</code> (or{' '}
                <code className="font-mono">test</code>), so they can never touch a production system. Restart the
                backend in dev mode and reload this page.
              </>
            }
          />
        ) : scenarios.error && !scenarios.data ? (
          <ErrorState error={scenarios.error} title="Could not load the demo scenarios" onRetry={scenarios.reload} />
        ) : scenarios.data && firstScenario ? (
          <>
            <HowToPresent />
            <DemoStage
              key={resetCount}
              scenarios={scenarios.data}
              firstScenario={firstScenario}
              demo={demo}
              resetting={reset.pending}
            />
            <ScanCard />
          </>
        ) : scenarios.data ? (
          <EmptyState title="No demo scenarios" message="The backend returned an empty scenario list." />
        ) : null}
      </div>

      {/* Outside the zoomed wrapper: a fixed-position overlay inside `zoom` would be scaled off-screen. */}
      <ConfirmDialog
        open={confirmReset}
        title="Reset the demo?"
        message={
          <>
            This deletes the <b>whole audit log</b>, every <b>approval</b> and all <b>policy edits</b>, then re-seeds
            the demo agents with their original policies. Use it between audiences. It cannot be undone.
            {resetConflict && (
              <span role="status" className="mt-3 block rounded-md border border-dashed border-zinc-500 bg-zinc-50 px-3 py-2 text-[13px]">
                {resetConflict}
              </span>
            )}
          </>
        }
        confirmLabel="Reset demo"
        pending={reset.pending}
        error={resetConflict ? null : reset.error}
        onConfirm={() => void onConfirmReset()}
        onCancel={() => setConfirmReset(false)}
      />
    </>
  );
}

/** Scenario picker + the side-by-side run of the selected scenario. */
interface DemoStageProps {
  scenarios: DemoScenario[];
  /** Selected by default (passed separately so it is never undefined). */
  firstScenario: DemoScenario;
  /** The page's run (shared with the reset button). */
  demo: UseDemoRunResult;
  /** A reset is in flight: launching now would be refused. */
  resetting: boolean;
}

function DemoStage({ scenarios, firstScenario, demo, resetting }: DemoStageProps) {
  const [selectedId, setSelectedId] = useState<string>(firstScenario.id);
  const selected = scenarios.find((s) => s.id === selectedId) ?? firstScenario;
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
  const playing =
    hasRun && (demo.running || !right.done) && state.protectedError === null && state.conflict === null;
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
        <ScenarioPicker scenarios={scenarios} selectedId={selected.id} onSelect={onSelect} disabled={demo.running || resetting} />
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
            disabled={resetting}
            onClick={onLaunch}
            className="min-h-[52px] px-6 text-[17px]"
          >
            {demo.running ? 'Attack running…' : 'Launch attack'}
          </Button>
          {resetting ? (
            <span className="text-[13px] text-zinc-600">Resetting the demo…</span>
          ) : (
            !hasRun && (
              <span className="text-[13px] text-zinc-600">Runs the unprotected side first, then the protected side.</span>
            )
          )}
        </div>

        {hasRun && state.conflict && (
          <p role="status" className="mb-4 rounded-md border border-dashed border-zinc-500 bg-zinc-50 px-3 py-2 text-[13px]">
            {state.conflict}
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <AttackColumn
            side="unprotected"
            result={hasRun ? state.unprotected : null}
            pending={hasRun && state.pendingSide === 'unprotected'}
            queued={false}
            refused={hasRun && state.conflict !== null}
            error={hasRun ? state.unprotectedError : null}
            shown={left.shown}
            revealDone={left.done}
          />
          <AttackColumn
            side="protected"
            result={hasRun ? state.protected : null}
            pending={hasRun && state.pendingSide === 'protected'}
            queued={hasRun && state.pendingSide === 'unprotected'}
            refused={hasRun && state.conflict !== null}
            error={hasRun ? state.protectedError : null}
            shown={right.shown}
            revealDone={right.done}
          />
        </div>

        {settled && (
          <div className="mt-4 flex justify-end">
            <Button disabled={resetting} onClick={onLaunch}>
              Run again
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
