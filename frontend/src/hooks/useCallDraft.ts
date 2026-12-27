/**
 * useCallDraft: the Playground's "Build a call" form state.
 *
 *   const draft = useCallDraft(catalog);
 *   draft.state.agentId / toolName / fields / mode / rawText / problem
 *   draft.selectTool('send_email');
 *   const built = draft.build();   // { ok, call } or { ok: false } + problem shown
 *
 * The form has two modes that edit the same arguments:
 * - `form`: one field per catalog parameter, kept as typed text;
 * - `raw`: a JSON editor for power users (and for arguments the form cannot
 *   show, e.g. a preset with an extra field).
 * Switching mode converts between the two; a switch back to the form that
 * would lose data is refused with a readable `problem` instead.
 *
 * Choosing a tool fills its example arguments, so a first-time visitor can
 * press Send straight away and then start changing things.
 */
import { useCallback, useReducer } from 'react';
import type { JsonObject, PlaygroundCatalog, PlaygroundPresetCall, PlaygroundTool } from '../api/types';
import { logger } from '../lib/logger';
import {
  argumentsFitForm,
  argumentsToFields,
  type FieldValues,
  fieldsToArguments,
  parseRawArguments,
} from '../lib/playgroundArgs';

export type DraftMode = 'form' | 'raw';

export interface DraftState {
  agentId: string;
  toolName: string;
  fields: FieldValues;
  mode: DraftMode;
  rawText: string;
  /** A readable problem with the draft (shown next to the form), or null. */
  problem: string | null;
}

/** What the playground sends, minus session and layers (the page adds those). */
export interface DraftCall {
  agent_id: string;
  tool: string;
  arguments: JsonObject;
}

type Action =
  | { type: 'agent'; agentId: string }
  | { type: 'tool'; tool: PlaygroundTool }
  | { type: 'field'; name: string; value: string }
  | { type: 'example'; tool: PlaygroundTool }
  | { type: 'load'; agentId: string; tool: PlaygroundTool; args: JsonObject }
  | { type: 'mode'; mode: DraftMode; tool: PlaygroundTool | undefined }
  | { type: 'raw'; text: string }
  | { type: 'problem'; problem: string | null };

function toRawText(args: JsonObject): string {
  return JSON.stringify(args, null, 2);
}

function reducer(state: DraftState, action: Action): DraftState {
  switch (action.type) {
    case 'agent':
      // The tool stays selected: trying an allowed tool with a different
      // agent is exactly the kind of comparison the playground is for.
      return { ...state, agentId: action.agentId, problem: null };
    case 'tool':
    case 'example': {
      const example = action.tool.example_arguments;
      return {
        ...state,
        toolName: action.tool.name,
        fields: argumentsToFields(action.tool, example),
        rawText: toRawText(example),
        problem: null,
      };
    }
    case 'field':
      return { ...state, fields: { ...state.fields, [action.name]: action.value }, problem: null };
    case 'load': {
      const fits = argumentsFitForm(action.tool, action.args);
      return {
        agentId: action.agentId,
        toolName: action.tool.name,
        fields: argumentsToFields(action.tool, action.args),
        rawText: toRawText(action.args),
        // Open in the JSON editor when the form would drop something.
        mode: fits ? 'form' : 'raw',
        problem: null,
      };
    }
    case 'mode': {
      if (action.mode === state.mode || !action.tool) {
        return state;
      }
      if (action.mode === 'raw') {
        const built = fieldsToArguments(action.tool, state.fields, false);
        return { ...state, mode: 'raw', rawText: built.ok ? toRawText(built.args) : state.rawText, problem: null };
      }
      const parsed = parseRawArguments(state.rawText);
      if (!parsed.ok) {
        return { ...state, problem: parsed.error };
      }
      if (!argumentsFitForm(action.tool, parsed.args)) {
        return {
          ...state,
          problem: 'These arguments have fields or types the form cannot show. Keep editing them as JSON.',
        };
      }
      return { ...state, mode: 'form', fields: argumentsToFields(action.tool, parsed.args), problem: null };
    }
    case 'raw':
      return { ...state, rawText: action.text, problem: null };
    case 'problem':
      return { ...state, problem: action.problem };
    default:
      return state;
  }
}

/** First active agent (a frozen one is a later experiment), and its first allowed tool. */
function initialState(catalog: PlaygroundCatalog): DraftState {
  const agent = catalog.agents.find((a) => a.status === 'active') ?? catalog.agents[0];
  const tool = catalog.tools.find((t) => agent?.allowed_tools.includes(t.name)) ?? catalog.tools[0];
  const example = tool?.example_arguments ?? {};
  return {
    agentId: agent?.id ?? '',
    toolName: tool?.name ?? '',
    fields: tool ? argumentsToFields(tool, example) : {},
    mode: 'form',
    rawText: toRawText(example),
    problem: null,
  };
}

export type BuildResult = { ok: true; call: DraftCall } | { ok: false };

export interface UseCallDraftResult {
  state: DraftState;
  tool: PlaygroundTool | undefined;
  selectAgent: (agentId: string) => void;
  selectTool: (toolName: string) => void;
  setField: (name: string, value: string) => void;
  fillExample: () => void;
  setMode: (mode: DraftMode) => void;
  setRawText: (text: string) => void;
  /** Put a call (e.g. a real-life case's first call) into the form. */
  load: (call: PlaygroundPresetCall) => void;
  /** Validate and return the call to send; on failure `state.problem` says why. */
  build: () => BuildResult;
}

export function useCallDraft(catalog: PlaygroundCatalog): UseCallDraftResult {
  const [state, dispatch] = useReducer(reducer, catalog, initialState);
  const findTool = useCallback((name: string) => catalog.tools.find((t) => t.name === name), [catalog]);
  const tool = findTool(state.toolName);

  const selectAgent = useCallback((agentId: string) => dispatch({ type: 'agent', agentId }), []);
  const selectTool = useCallback(
    (toolName: string) => {
      const next = findTool(toolName);
      if (next) {
        dispatch({ type: 'tool', tool: next });
      }
    },
    [findTool],
  );
  const setField = useCallback((name: string, value: string) => dispatch({ type: 'field', name, value }), []);
  const fillExample = useCallback(() => {
    if (tool) {
      dispatch({ type: 'example', tool });
    }
  }, [tool]);
  const setMode = useCallback((mode: DraftMode) => dispatch({ type: 'mode', mode, tool }), [tool]);
  const setRawText = useCallback((text: string) => dispatch({ type: 'raw', text }), []);

  const load = useCallback(
    (call: PlaygroundPresetCall) => {
      const target = findTool(call.tool);
      if (!target || !catalog.agents.some((a) => a.id === call.agent_id)) {
        // A preset naming something the catalog does not have is a backend
        // data problem; say so instead of loading half a call.
        logger.warn(`Cannot load ${call.agent_id}/${call.tool} into the editor: not in the catalog`);
        dispatch({ type: 'problem', problem: `This case uses ${call.tool} as ${call.agent_id}, which this backend does not offer.` });
        return;
      }
      dispatch({ type: 'load', agentId: call.agent_id, tool: target, args: call.arguments });
    },
    [catalog.agents, findTool],
  );

  const build = useCallback((): BuildResult => {
    if (!tool || !state.agentId) {
      dispatch({ type: 'problem', problem: 'Pick an agent and a tool first.' });
      return { ok: false };
    }
    const built = state.mode === 'raw' ? parseRawArguments(state.rawText) : fieldsToArguments(tool, state.fields);
    if (!built.ok) {
      dispatch({ type: 'problem', problem: built.error });
      return { ok: false };
    }
    return { ok: true, call: { agent_id: state.agentId, tool: tool.name, arguments: built.args } };
  }, [tool, state.agentId, state.mode, state.rawText, state.fields]);

  return { state, tool, selectAgent, selectTool, setField, fillExample, setMode, setRawText, load, build };
}
