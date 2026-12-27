/**
 * PresenterToggle: switches the Live demo's presenter mode (larger text and
 * badges for projectors). A toggle button with aria-pressed, so screen
 * readers announce "pressed" / "not pressed".
 */
import Button from '../Button';

interface PresenterToggleProps {
  on: boolean;
  onToggle: () => void;
}

export default function PresenterToggle({ on, onToggle }: PresenterToggleProps) {
  return (
    <Button aria-pressed={on} onClick={onToggle} className={on ? 'border-blue-600 ring-1 ring-blue-600' : ''}>
      Presenter mode: {on ? 'on' : 'off'}
    </Button>
  );
}
