/**
 * SegmentedControl: a small group of toggle buttons where exactly one option
 * is active. Two looks from the wireframes:
 * - "segment": joined buttons (time range 24h/7d/30d, Visual/YAML)
 * - "pill":    separate rounded pills (approval status filter)
 * Uses aria-pressed so screen readers announce which option is selected.
 */
interface Option<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  variant?: 'segment' | 'pill';
  /** Segment look only: stretch to the container width with equal buttons (narrow sidebars). */
  fullWidth?: boolean;
}

export default function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  variant = 'segment',
  fullWidth = false,
}: SegmentedControlProps<T>) {
  if (variant === 'pill') {
    return (
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={`min-h-touch rounded-full px-4 ${
                active ? 'bg-zinc-900 font-semibold text-white' : 'border border-zinc-400 bg-white hover:bg-zinc-50'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={label}
      className={`flex overflow-hidden rounded-md border border-zinc-400 ${fullWidth ? 'w-full' : ''}`}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`min-h-touch ${fullWidth ? 'flex-1 px-2' : 'px-3.5'} ${index > 0 ? 'border-l border-zinc-400' : ''} ${
              active ? 'bg-zinc-900 text-white' : 'bg-white hover:bg-zinc-50'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
