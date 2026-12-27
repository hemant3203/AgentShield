/**
 * ParamField: one tool argument in the Playground form, rendered from its
 * catalog type:
 *   string       -> one-line input
 *   text         -> textarea
 *   string_list  -> input, comma- or line-separated, with the parsed items
 *                   shown as chips so the user sees exactly what is sent
 *   number       -> number input (any number)
 *   integer      -> number input with step 1
 *
 * The value is always the typed text; conversion to JSON happens when the
 * call is sent (src/lib/playgroundArgs.ts). Chips and values are user text,
 * rendered as React text only.
 */
import type { PlaygroundParameter } from '../../api/types';
import { parseList } from '../../lib/playgroundArgs';

interface ParamFieldProps {
  /** Unique id prefix for the label/description wiring. */
  idPrefix: string;
  param: PlaygroundParameter;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

const INPUT_CLASSES =
  'w-full rounded-md border border-zinc-400 bg-white px-3 py-2 text-[14px] disabled:cursor-not-allowed disabled:opacity-60';

export default function ParamField({ idPrefix, param, value, onChange, disabled = false }: ParamFieldProps) {
  const id = `${idPrefix}-${param.name}`;
  const descriptionId = `${id}-description`;
  const common = {
    id,
    value,
    disabled,
    'aria-describedby': descriptionId,
    'aria-required': param.required,
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] font-semibold">
        <span className="font-mono">{param.name}</span>
        {param.required ? (
          <span className="text-zinc-600"> (required)</span>
        ) : (
          <span className="font-normal text-zinc-500"> (optional)</span>
        )}
      </label>
      <p id={descriptionId} className="text-[12px] text-zinc-600">
        {param.description}
        {param.type === 'string_list' && ' Separate items with commas or new lines.'}
      </p>

      {param.type === 'text' ? (
        <textarea
          {...common}
          rows={4}
          onChange={(e) => onChange(e.target.value)}
          className={`${INPUT_CLASSES} font-mono text-[13px]`}
        />
      ) : param.type === 'number' || param.type === 'integer' ? (
        <input
          {...common}
          type="number"
          inputMode={param.type === 'integer' ? 'numeric' : 'decimal'}
          step={param.type === 'integer' ? 1 : 'any'}
          onChange={(e) => onChange(e.target.value)}
          className={`${INPUT_CLASSES} min-h-touch`}
        />
      ) : (
        <input
          {...common}
          type="text"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          className={`${INPUT_CLASSES} min-h-touch font-mono text-[13px]`}
        />
      )}

      {param.type === 'string_list' && <ListChips items={parseList(value)} />}
    </div>
  );
}

/** The parsed items of a string_list, as the gateway will receive them. */
function ListChips({ items }: { items: string[] }) {
  if (items.length === 0) {
    return null;
  }
  return (
    <ul aria-label="Items that will be sent" className="flex flex-wrap gap-1.5">
      {items.map((item, index) => (
        <li
          // Items can repeat (that is a valid experiment too), so the index is part of the key.
          key={`${index}-${item}`}
          className="max-w-full break-all rounded-full border border-zinc-300 bg-zinc-100 px-2.5 py-0.5 font-mono text-[12px]"
        >
          {item}
        </li>
      ))}
    </ul>
  );
}
