/**
 * Playground screen (/playground): send any tool call as any agent and
 * watch each of the 8 checkpoints decide. Dev/test only: the backend mounts
 * /v1/playground/* only when AGENTSHIELD_ENVIRONMENT is `dev` or `test`
 * (api-contract.md section 9).
 *
 * Built for a non-technical audience (a manager, hackathon judges) who
 * should come to trust the gateway by trying things themselves:
 * - left: "Build a call" (session, agent, tool, arguments) and
 *   "Protections" (switch layers off; the call then runs in a sandbox copy
 *   and a banner says so);
 * - right: "What happened", the pipeline revealed checkpoint by checkpoint
 *   with a plain explanation per step, then the verdict, and the session's
 *   call history;
 * - below: "Real-life cases", one-click multi-step scenarios with an
 *   "expected vs what happened" check.
 *
 * Header: the Live demo's presenter mode (same switch, same zoom).
 *
 * Panels live in src/components/playground/; state in useCallDraft (the
 * form), usePlaygroundSession (session + history) and usePresetRun (cases).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getPlaygroundCatalog, listPlaygroundPresets } from '../api/playground';
import type { PlaygroundCatalog, PlaygroundLayerKey, PlaygroundPreset } from '../api/types';
import Button from '../components/Button';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import PresenterToggle from '../components/demo/PresenterToggle';
import CallBuilder from '../components/playground/CallBuilder';
import CallHistory from '../components/playground/CallHistory';
import LayerSwitches from '../components/playground/LayerSwitches';
import PipelineView from '../components/playground/PipelineView';
import PresetList from '../components/playground/PresetList';
import PresetRun from '../components/playground/PresetRun';
import ResultPanel from '../components/playground/ResultPanel';
import SessionBar from '../components/playground/SessionBar';
import { useApi } from '../hooks/useApi';
import { useCallDraft } from '../hooks/useCallDraft';
import { usePlaygroundSession } from '../hooks/usePlaygroundSession';
import { usePresenterMode } from '../hooks/usePresenterMode';
import { usePresetRun } from '../hooks/usePresetRun';
import { usePrefersReducedMotion, useStaggeredReveal } from '../hooks/useStaggeredReveal';
import { PIPELINE_STEPS } from '../lib/pipeline';
import { ALL_LAYERS_ON, type LayerState, offLayerKeys, serverOffLabels } from '../lib/playgroundLayers';

/** Same projector zoom as the Live demo (see LiveDemoPage for why `zoom`). */
const PRESENTER_ZOOM = 1.25;

/** A little slower than the Live demo: each checkpoint has a sentence to read. */
const CHECKPOINT_REVEAL_MS = 700;

export default function PlaygroundPage() {
  const catalog = useApi(getPlaygroundCatalog);
  const notDevMode = catalog.error?.isNotFound === true && !catalog.data;
  const [presenter, togglePresenter] = usePresenterMode();

  return (
    <div className="flex flex-col gap-6" style={presenter ? { zoom: PRESENTER_ZOOM } : undefined}>
      <PageHeader
        title="Playground"
        eyebrow="Dev / test only"
        description="Send any action as any agent and watch each of the 8 checkpoints decide. Turn protections off to see what gets through."
        actions={<PresenterToggle on={presenter} onToggle={togglePresenter} />}
      />

      {catalog.loading ? (
        <Spinner label="Loading the playground…" showLabel />
      ) : notDevMode ? (
        <EmptyState
          title="The playground is switched off on this backend"
          message={
            <>
              The playground endpoints only exist when the backend runs with{' '}
              <code className="font-mono">AGENTSHIELD_ENVIRONMENT=dev</code> (or <code className="font-mono">test</code>),
              so they can never touch a production system. Restart the backend in dev mode and reload this page.
            </>
          }
        />
      ) : catalog.error && !catalog.data ? (
        <ErrorState error={catalog.error} title="Could not load the playground" onRetry={catalog.reload} />
      ) : catalog.data && catalog.data.agents.length > 0 && catalog.data.tools.length > 0 ? (
        <Workspace catalog={catalog.data} onCatalogStale={catalog.refresh} />
      ) : catalog.data ? (
        <EmptyState
          title="Nothing to play with yet"
          message="The backend returned no agents or no tools. Reset the demo on the Live demo screen to re-seed them."
        />
      ) : null}
    </div>
  );
}

interface WorkspaceProps {
  catalog: PlaygroundCatalog;
  /** Reload the catalog in the background (agent status can change, e.g. the breaker freezes one). */
  onCatalogStale: () => Promise<void>;
}

/** Everything below the header; mounted once the catalog is loaded so the form can start from it. */
function Workspace({ catalog, onCatalogStale }: WorkspaceProps) {
  const draft = useCallDraft(catalog);
  const session = usePlaygroundSession();
  const presetRun = usePresetRun();
  const presets = useApi(listPlaygroundPresets);
  const reducedMotion = usePrefersReducedMotion();

  const [layers, setLayers] = useState<LayerState>(ALL_LAYERS_ON);
  const sandbox = offLayerKeys(catalog.layers, layers).length > 0;
  const builderRef = useRef<HTMLDivElement>(null);

  const response = session.selected?.response ?? null;
  const reveal = useStaggeredReveal({
    total: PIPELINE_STEPS.length,
    runKey: session.revealKey,
    active: response !== null,
    intervalMs: CHECKPOINT_REVEAL_MS,
  });

  // A send error (e.g. 422) describes the arguments that were sent; once
  // the user edits the draft it no longer applies, so drop it.
  const { clearError } = session;
  const { agentId, toolName, fields, mode, rawText } = draft.state;
  useEffect(() => {
    clearError();
  }, [clearError, agentId, toolName, fields, mode, rawText]);

  const onSend = async () => {
    const built = draft.build();
    if (!built.ok) {
      return;
    }
    const ok = await session.send(built.call, layers);
    if (ok) {
      // Real calls can trip the breaker and freeze the agent: refresh its label.
      void onCatalogStale();
    }
  };

  const setLayer = useCallback((key: PlaygroundLayerKey, on: boolean) => {
    setLayers((prev) => ({ ...prev, [key]: on }));
  }, []);

  /**
   * Cases run in the sandbox: with every protection on by default, or with
   * the page's switches ("Run with my switches"). The catalog is refreshed
   * afterwards only in case an older backend ignored `sandbox` and ran the
   * case for real (which can freeze an agent).
   */
  const onRunPreset = async (preset: PlaygroundPreset, withSwitches: boolean) => {
    await presetRun.run(preset, withSwitches ? layers : undefined);
    void onCatalogStale();
  };
  const offKeys = offLayerKeys(catalog.layers, layers);
  const offLabels = catalog.layers.filter((l) => offKeys.includes(l.key)).map((l) => l.label);

  const onLoadPreset = (preset: PlaygroundPreset) => {
    const first = preset.calls[0];
    if (!first) {
      return;
    }
    draft.load(first);
    session.clearError();
    builderRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <div ref={builderRef} className="scroll-mt-4">
            <Card title="Build a call" description="Pick who is asking, what they want to do, and with which details.">
              <div className="flex flex-col gap-5">
                <SessionBar
                  sessionId={session.sessionId}
                  calls={session.history.length}
                  onNewSession={() => void session.newSession()}
                  resetting={session.resetting}
                  disabled={session.sending}
                  error={session.resetError}
                />
                <div className="border-t border-zinc-200 pt-4">
                  <CallBuilder
                    catalog={catalog}
                    draft={draft}
                    sending={session.sending}
                    resetting={session.resetting}
                    sandbox={sandbox}
                    serverOff={serverOffLabels(catalog.layers)}
                    onSend={() => void onSend()}
                    error={session.error}
                  />
                </div>
              </div>
            </Card>
          </div>

          <Card
            title="Protections"
            description="Each switch is one layer of the gateway. Turn one off and send the same call again. The switches apply to the calls you build above; real-life cases below run with every protection on unless you pick “Run with my switches”."
          >
            <LayerSwitches
              layers={catalog.layers}
              state={layers}
              onChange={setLayer}
              onAllOn={() => setLayers(ALL_LAYERS_ON)}
              disabled={session.sending}
            />
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card
            title="What happened"
            description={
              response
                ? `Call #${session.selected?.id ?? ''}: ${session.selected?.call.tool ?? ''} as ${session.selected?.call.agent_id ?? ''}`
                : 'Send a call to see each checkpoint decide, one after the other.'
            }
            actions={
              response && !reveal.done ? (
                <Button size="sm" onClick={reveal.revealAll}>
                  Show all
                </Button>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-5">
              <PipelineView checkpoints={catalog.checkpoints} layers={catalog.layers} response={response} shown={reveal.shown} />
              {response && reveal.done && (
                <ResultPanel response={response} layers={catalog.layers} onTurnLayerOn={(key) => setLayer(key, true)} />
              )}
            </div>
          </Card>

          <Card title="This session's calls" description="Newest first. Click a call to see its checkpoints again.">
            <CallHistory history={session.history} selectedId={session.selected?.id ?? null} onSelect={session.select} />
          </Card>
        </div>
      </div>

      <Card
        title="Real-life cases"
        description="Attacks that happen to real companies, one click each. Each case runs its calls in order in a fresh session, in a safe sandbox copy with every protection on, so it tells the same story every time and never touches the real agents."
      >
        {presets.loading ? (
          <Spinner label="Loading real-life cases…" showLabel />
        ) : presets.error && !presets.data ? (
          presets.error.isNotFound ? (
            <EmptyState title="No real-life cases on this backend" message="This backend does not offer playground presets yet." />
          ) : (
            <ErrorState error={presets.error} title="Could not load the real-life cases" onRetry={presets.reload} />
          )
        ) : presets.data && presets.data.length > 0 ? (
          <div className="flex flex-col gap-5">
            <PresetList
              presets={presets.data}
              activeId={presetRun.state.preset?.id ?? null}
              running={presetRun.state.running}
              offLabels={offLabels}
              onRun={(preset) => void onRunPreset(preset, false)}
              onRunWithSwitches={(preset) => void onRunPreset(preset, true)}
              onLoad={onLoadPreset}
            />
            <PresetRun state={presetRun.state} checkpoints={catalog.checkpoints} layers={catalog.layers} />
          </div>
        ) : (
          <EmptyState title="No real-life cases" message="The backend returned an empty list." />
        )}
      </Card>
    </>
  );
}
