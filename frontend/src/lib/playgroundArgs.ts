/**
 * Turning tool arguments into Playground form fields and back.
 *
 * The form keeps every field as the text the user typed (so a half-typed
 * number or a trailing comma in a recipient list is not "corrected" under
 * their cursor) and only converts to JSON when the call is sent or when the
 * user switches to the Raw JSON editor. Field types come from the catalog
 * (contract section 9, `parameters[].type`):
 *
 *   string, text   -> the string as is
 *   string_list    -> comma- or line-separated text <-> string[]
 *   number         -> any finite number
 *   integer        -> a whole number
 */
import type { JsonObject, JsonValue, PlaygroundAgent, PlaygroundParameter, PlaygroundTool } from '../api/types';

/** The form's text per parameter name. */
export type FieldValues = Record<string, string>;

export type ArgumentsResult = { ok: true; args: JsonObject } | { ok: false; error: string };

/** Split a string_list field on commas and new lines, dropping empty entries. */
export function parseList(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function valueToText(param: PlaygroundParameter, value: JsonValue | undefined): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (param.type === 'string_list' && Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ');
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return String(value);
  }
  return JSON.stringify(value);
}

/** Field texts for a set of arguments (e.g. the tool's example_arguments). */
export function argumentsToFields(tool: PlaygroundTool, args: JsonObject): FieldValues {
  return Object.fromEntries(tool.parameters.map((param) => [param.name, valueToText(param, args[param.name])]));
}

/**
 * Whether the form can carry this value to the gateway unchanged. Empty
 * values do not fit: the form leaves an empty field out of the request (and
 * trims list items), so raw `{"subject": ""}` or `{"to": []}` would silently
 * become "no subject" / "no recipients" after a switch to the form. Such
 * arguments stay in the Raw JSON editor, where they are sent as written.
 */
function valueFitsParam(param: PlaygroundParameter, value: JsonValue): boolean {
  switch (param.type) {
    case 'string':
    case 'text':
      return typeof value === 'string' && value.trim() !== '';
    case 'string_list':
      // Items are joined with ", " in the form, so an item containing a comma
      // or a new line would be split in two on the way back, and padded or
      // blank items would be trimmed or dropped.
      return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((item) => typeof item === 'string' && item.trim() !== '' && item.trim() === item && !/[,\n]/.test(item))
      );
    case 'number':
      return typeof value === 'number';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    default:
      return false;
  }
}

/**
 * True when the form can show these arguments without losing anything:
 * every key is a known parameter and every value has the parameter's type.
 * Arguments that do not fit (e.g. a preset with an extra field, or a wrong
 * type on purpose) are opened in the Raw JSON editor instead.
 */
export function argumentsFitForm(tool: PlaygroundTool, args: JsonObject): boolean {
  const params = new Map(tool.parameters.map((param) => [param.name, param]));
  return Object.entries(args).every(([name, value]) => {
    const param = params.get(name);
    return param !== undefined && valueFitsParam(param, value);
  });
}

/**
 * Build the JSON arguments from the form.
 *
 * - `strict` (when sending): missing required fields and unreadable numbers
 *   are errors, reported in one sentence next to the form.
 * - not strict (when switching to Raw JSON): never fails; an unreadable
 *   number is kept as the typed text so the user can fix it in the editor.
 *
 * Empty optional fields are left out rather than sent as "".
 */
export function fieldsToArguments(tool: PlaygroundTool, fields: FieldValues, strict = true): ArgumentsResult {
  const args: JsonObject = {};
  const missing: string[] = [];
  const badNumbers: string[] = [];

  for (const param of tool.parameters) {
    const text = fields[param.name] ?? '';
    if (param.type === 'string_list') {
      const items = parseList(text);
      if (items.length > 0) {
        args[param.name] = items;
      } else if (param.required) {
        missing.push(param.name);
      }
      continue;
    }
    if (text.trim() === '') {
      if (param.required) {
        missing.push(param.name);
      }
      continue;
    }
    if (param.type === 'number' || param.type === 'integer') {
      const number = Number(text);
      const valid = Number.isFinite(number) && (param.type === 'number' || Number.isInteger(number));
      if (valid) {
        args[param.name] = number;
      } else {
        badNumbers.push(param.name);
        args[param.name] = text;
      }
      continue;
    }
    args[param.name] = text;
  }

  if (strict && missing.length > 0) {
    return { ok: false, error: `Please fill in: ${missing.join(', ')}.` };
  }
  if (strict && badNumbers.length > 0) {
    return { ok: false, error: `Not a valid number: ${badNumbers.join(', ')}.` };
  }
  return { ok: true, args };
}

/** Parse the Raw JSON editor: it must hold one JSON object. */
export function parseRawArguments(text: string): ArgumentsResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'invalid JSON';
    return { ok: false, error: `The arguments are not valid JSON (${reason}).` };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'The arguments must be a JSON object, like {"to": ["someone@company.com"]}.' };
  }
  return { ok: true, args: value as JsonObject };
}

/**
 * Split the catalog's tools for the tool picker: the ones the agent's rule
 * book allows first, then the rest. Trying a forbidden tool is a valid
 * experiment (checkpoint 3 should stop it), so those are kept, not hidden.
 */
export function groupToolsForAgent(
  tools: PlaygroundTool[],
  agent: PlaygroundAgent | undefined,
): { allowed: PlaygroundTool[]; notAllowed: PlaygroundTool[] } {
  const allowedNames = new Set(agent?.allowed_tools ?? []);
  return {
    allowed: tools.filter((tool) => allowedNames.has(tool.name)),
    notAllowed: tools.filter((tool) => !allowedNames.has(tool.name)),
  };
}
