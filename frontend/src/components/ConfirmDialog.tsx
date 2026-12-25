/**
 * ConfirmDialog: "are you sure?" step for consequential actions (freeze all
 * agents, kill switch). Optionally asks for a reason, which is written to the
 * audit log together with the action.
 */
import { useState, type ReactNode } from 'react';
import type { ApiError } from '../api/client';
import Button from './Button';
import type { ButtonVariant } from './buttonStyles';
import ErrorState from './ErrorState';
import Modal from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  confirmVariant?: ButtonVariant;
  /** Ask for a reason; its default text is `defaultReason`. */
  withReason?: boolean;
  defaultReason?: string;
  pending?: boolean;
  error?: ApiError | null;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  confirmVariant = 'dark',
  withReason = false,
  defaultReason = '',
  pending = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState(defaultReason);

  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      dismissible={!pending}
      footer={
        <>
          <Button onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={confirmVariant}
            loading={pending}
            disabled={withReason && reason.trim() === ''}
            onClick={() => onConfirm(reason.trim())}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-zinc-700">{message}</div>
      {withReason && (
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
          Reason (written to the audit log)
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-touch rounded-md border border-zinc-400 px-3 font-normal"
          />
        </label>
      )}
      {error && <ErrorState error={error} title="Action failed" compact />}
    </Modal>
  );
}
