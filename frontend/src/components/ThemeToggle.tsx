/**
 * ThemeToggle: Light / Dark / System switch, shown in the sidebar footer.
 *
 * Reuses SegmentedControl (aria-pressed buttons in a labelled group), so it
 * is keyboard- and screen-reader-friendly with 44px touch targets. When
 * "System" is selected, a small hint says which theme the OS picked, so a
 * presenter knows what the audience sees. State lives in useTheme.
 */
import { useTheme, type ThemePreference } from '../hooks/useTheme';
import SegmentedControl from './SegmentedControl';

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

export default function ThemeToggle() {
  const { preference, resolved, setPreference } = useTheme();

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12px] font-semibold text-zinc-600">
        Theme
        {preference === 'system' && <span className="font-normal"> · following system ({resolved})</span>}
      </span>
      <SegmentedControl
        label="Colour theme"
        options={OPTIONS}
        value={preference}
        onChange={setPreference}
        fullWidth
      />
    </div>
  );
}
