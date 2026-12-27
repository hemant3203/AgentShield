/**
 * CallBuilder: the Playground's "Build a call" form.
 *
 * - Agent: every agent in the catalog with its tier and status. Frozen
 *   agents stay selectable (labelled), because "what does a frozen agent
 *   get?" is a good question to answer live: checkpoint 2 stops it.
 * - Tool: grouped into the tools this agent's rule book allows, then the
 *   ones it does not. Forbidden tools are kept on purpose: trying one is
 *   the quickest way to see the policy engine (checkpoint 3) at work.
 * - Arguments: one field per catalog parameter (ParamField), "Fill example"
 *   and a Raw JSON editor for power users.
 * - Send: the label says where the call will run (real gateway or sandbox),
 *   so the audience always knows whether it touches the real system.
 *
 * Errors next to the button: problems found before sending (missing
 * fields, bad JSON) and the backend's readable 422/404 `detail`.
 */
import type { FormEvent } from 'react';
import type { ApiError } from '../../api/client';
import type { Capability, PlaygroundAgent, PlaygroundCatalog, Tier } from '../../api/types';
import type { UseCallDraftResult } from '../../hooks/useCallDraft';
import { groupToolsForAgent } from '../../lib/playgroundArgs';
import Button from '../Button';
import ErrorState from '../ErrorState';
import SegmentedControl from '../SegmentedControl';
import ParamField from './ParamField';

const TIER_HINT: Record<Tier, string> = {
  T0: 'read-only',
  T1: 'low risk',
  T2: 'can contact people',
  T3: 'can move money or change infrastructure',
};

/** What a tool's capabilities mean, in plain words. */
const CAPABILITY_LABEL: Record<Capability, string> = {
  private_data: 'reads private data',
  untrusted_input: 'reads outside content',
  external_comm: 'talks to the outside',
  financial: 'moves money',
  destructive: 'can delete things',
};

const SELECT_CLASSES =
  'min-h-touch w-full rounded-md border border-zinc-400 bg-white px-3 text-[14px] disabled:cursor-not-allowed disabled:opacity-60';

/** Short enough for a narrow select; the agent id is shown under it. */
function agentOptionLabel(agent: PlaygroundAgent): string {
  const frozen = agent.status === 'frozen' ? ' · FROZEN' : '';
  return `${agent.name} · ${agent.tier}${frozen}`;
}

/** Title for a send error, by status: the backend's `detail` follows it. */
function sendErrorTitle(error: ApiError): string {
  if (error.status === 422) return 'The gateway could not read these arguments';
  if (error.status === 404) return 'Unknown agent or tool';
  return 'The call could not be sent';
}

interface CallBuilderProps {
  catalog: PlaygroundCatalog;
  draft: UseCallDraftResult;
  /** A call is in flight. */
  sending: boolean;
  /** The session is being reset: sending now would use the old session id. */
  resetting?: boolean;
  /** Some layers are off: the call will run in the sandbox. */
  sandbox: boolean;
  /** Labels of layers switched off on the server (even the real gateway runs without them). */
  serverOff?: string[];
  onSend: () => void;
  /** Error from the last send (422 / 404 / network). */
  error: ApiError | null;
}

export default function CallBuilder({
  catalog,
  draft,
  sending,
  resetting = false,
  sandbox,
  serverOff = [],
  onSend,
  error,
}: CallBuilderProps) {
  const { state, tool } = draft;
  const agent = catalog.agents.find((a) => a.id === state.agentId);
  const { allowed, notAllowed } = groupToolsForAgent(catalog.tools, agent);
  const toolAllowed = agent?.allowed_tools.includes(state.toolName) ?? false;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    // Enter in a field submits the form even when the button is disabled.
    if (!resetting) {
      onSend();
    }
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="pg-agent" className="text-[13px] font-semibold">
            Act as agent
          </label>
          <select
            id="pg-agent"
            value={state.agentId}
            disabled={sending}
            onChange={(e) => draft.selectAgent(e.target.value)}
            className={SELECT_CLASSES}
          >
            {catalog.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {agentOptionLabel(a)}
              </option>
            ))}
          </select>
          {agent && (
            <p className="text-[12px] text-zinc-600">
              <span className="font-mono">{agent.id}</span> · tier {agent.tier} ({TIER_HINT[agent.tier]}) ·{' '}
              {agent.allowed_tools.length} allowed tools
              {agent.status === 'frozen' && (
                <span className="mt-1 block font-semibold text-zinc-900">
                  Frozen by the kill switch: every call stops at checkpoint 2 (circuit breaker). Try it.
                </span>
              )}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="pg-tool" className="text-[13px] font-semibold">
            Tool
          </label>
          <select
            id="pg-tool"
            value={state.toolName}
            disabled={sending}
            onChange={(e) => draft.selectTool(e.target.value)}
            className={`${SELECT_CLASSES} font-mono`}
          >
            {allowed.length > 0 && (
              <optgroup label="Allowed for this agent">
                {allowed.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </optgroup>
            )}
            {notAllowed.length > 0 && (
              <optgroup label="Not allowed for this agent (try one)">
                {notAllowed.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {tool && (
            <p className="text-[12px] text-zinc-600">
              {tool.description}
              {tool.capabilities.length > 0 && (
                <span className="block">
                  {tool.capabilities.map((c) => CAPABILITY_LABEL[c] ?? c).join(' · ')}
                </span>
              )}
              {!toolAllowed && (
                <span className="mt-1 block font-semibold text-zinc-900">
                  Not in this agent&apos;s rule book: expect checkpoint 3 (policy engine) to block it.
                </span>
              )}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-4">
        <h3 className="text-[15px] font-semibold">Arguments</h3>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={sending || !tool} onClick={draft.fillExample}>
            Fill example
          </Button>
          <SegmentedControl
            label="Argument editor"
            value={state.mode}
            onChange={draft.setMode}
            options={[
              { value: 'form', label: 'Form' },
              { value: 'raw', label: 'Raw JSON' },
            ]}
          />
        </div>
      </div>

      {!tool ? (
        <p className="text-[13px] text-zinc-600">Pick a tool to see its arguments.</p>
      ) : state.mode === 'raw' ? (
        <div className="flex flex-col gap-1">
          <label htmlFor="pg-raw" className="text-[13px] font-semibold">
            Arguments as JSON
          </label>
          <textarea
            id="pg-raw"
            rows={10}
            spellCheck={false}
            value={state.rawText}
            disabled={sending}
            onChange={(e) => draft.setRawText(e.target.value)}
            className="w-full rounded-md border border-zinc-400 bg-white px-3 py-2 font-mono text-[13px] disabled:opacity-60"
          />
          <p className="text-[12px] text-zinc-600">
            Sent exactly as written, so you can also try wrong types or extra fields.
          </p>
        </div>
      ) : tool.parameters.length === 0 ? (
        <p className="text-[13px] text-zinc-600">This tool takes no arguments.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {tool.parameters.map((param) => (
            <ParamField
              key={`${tool.name}-${param.name}`}
              idPrefix={`pg-${tool.name}`}
              param={param}
              value={state.fields[param.name] ?? ''}
              onChange={(value) => draft.setField(param.name, value)}
              disabled={sending}
            />
          ))}
        </div>
      )}

      {state.problem && (
        <p role="alert" className="rounded-md border border-zinc-900 px-3 py-2 text-[13px]">
          {state.problem}
        </p>
      )}
      {error && <ErrorState error={error} title={sendErrorTitle(error)} compact />}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" loading={sending} disabled={!tool || resetting} className="min-h-[52px] px-6 text-[16px]">
          {sending
            ? 'Sending…'
            : resetting
              ? 'Starting a new session…'
              : sandbox
                ? 'Send to the sandbox'
                : 'Send to the real gateway'}
        </Button>
        <span className="text-[12px] text-zinc-600">
          {sandbox
            ? 'Some protections are off, so this runs in a throw-away copy.'
            : serverOff.length > 0
              ? `Real gateway, recorded in the audit log (${serverOff.join(', ')} off on the server).`
              : 'All protections on: the call is recorded in the audit log.'}
        </span>
      </div>
    </form>
  );
}
