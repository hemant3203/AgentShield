/**
 * Modal: accessible dialog overlay used by the confirm dialogs and the
 * "Register agent" form.
 *
 * - role="dialog" + aria-modal + aria-labelledby for screen readers
 * - Escape and a click on the backdrop close it (unless `dismissible` is
 *   false, e.g. while the one-time API key is displayed)
 * - focus moves into the dialog on open, Tab / Shift+Tab cycle inside it
 *   (focus trap, so keyboard users cannot end up behind the overlay), and
 *   focus returns to the element that opened it on close
 */
import { useEffect, useId, useRef, type ReactNode } from 'react';

/** Elements that can receive keyboard focus inside the dialog. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Buttons row at the bottom. */
  footer?: ReactNode;
  dismissible?: boolean;
}

export default function Modal({ open, title, onClose, children, footer, dismissible = true }: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Callers usually pass an inline arrow for onClose, and `dismissible`
  // flips while an action is pending. Reading both through refs keeps the
  // effect below from re-running (and stealing focus back to the first
  // field) on every parent render; it only runs when the dialog opens.
  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  useEffect(() => {
    onCloseRef.current = onClose;
    dismissibleRef.current = dismissible;
  }, [onClose, dismissible]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusables = () => Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);

    // Focus the first form field or button inside the dialog.
    (focusables()[0] ?? panelRef.current)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dismissibleRef.current) {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      // Focus trap: wrap from the last element to the first (and back with
      // Shift+Tab). The list is read on every Tab because buttons get
      // enabled/disabled while the dialog is open.
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        event.preventDefault();
        panelRef.current?.focus();
        return;
      }
      const active = document.activeElement;
      const inside = active instanceof Node && panelRef.current?.contains(active);
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div
      // The backdrop must dim the page in both themes. zinc-900 turns
      // near-white in dark mode (it is a text colour there), so dark mode
      // uses a fixed black scrim instead.
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4 dark:bg-black/60"
      onMouseDown={(event) => {
        // Only a click on the backdrop itself closes, not one inside the panel.
        if (event.target === event.currentTarget && dismissible) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-lg border border-zinc-300 bg-white p-6 shadow-xl"
      >
        <h2 id={titleId} className="text-xl font-semibold">
          {title}
        </h2>
        <div className="flex flex-col gap-3">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}
