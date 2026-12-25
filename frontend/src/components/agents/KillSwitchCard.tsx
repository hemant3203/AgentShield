/**
 * KillSwitchCard: freeze or unfreeze one agent.
 *
 * A frozen agent is stopped at pipeline step 2 (circuit breaker): every
 * tool call is blocked until a person unfreezes it. The breaker also trips
 * automatically after too many violations; this is the manual switch.
 * Both directions ask for confirmation and are audited by the backend.
 */
import { useState } from 'react';
import { freezeAgent, unfreezeAgent } from '../../api/agents';
import type { Agent } from '../../api/types';
import { useAction } from '../../hooks/useAction';
import { formatDateTime } from '../../lib/format';
import Button from '../Button';
import Card from '../Card';
import ConfirmDialog from '../ConfirmDialog';

interface KillSwitchCardProps {
  agent: Agent;
  onChanged: (agent: Agent) => void;
}

export default function KillSwitchCard({ agent, onChanged }: KillSwitchCardProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const frozen = agent.status === 'frozen';
  const action = useAction((reason: string) => (frozen ? unfreezeAgent(agent.id) : freezeAgent(agent.id, reason)));

  const confirm = async (reason: string) => {
    const updated = await action.run(reason);
    if (updated) {
      setConfirmOpen(false);
      onChanged(updated);
    }
  };

  return (
    <Card title="Kill switch">
      {frozen ? (
        <p className="mb-3 text-[13px] text-zinc-600">
          <b className="text-zinc-900">{agent.id} is frozen</b>
          {agent.frozen_at ? ` since ${formatDateTime(agent.frozen_at)}` : ''}
          {agent.frozen_reason ? ` · ${agent.frozen_reason}` : ''}. Every tool call is blocked. Review its last session
          before unfreezing.
        </p>
      ) : (
        <p className="mb-3 text-[13px] text-zinc-600">
          Stops every tool call from {agent.id} at once and notifies its owner ({agent.owner}): a warning in the
          gateway log, plus Slack if a webhook is configured.
        </p>
      )}
      <Button variant={frozen ? 'primary' : 'dark'} onClick={() => setConfirmOpen(true)}>
        {frozen ? `Unfreeze ${agent.id}` : `Freeze ${agent.id}`}
      </Button>

      <ConfirmDialog
        // key: reset the reason field when switching agents or state.
        key={`${agent.id}-${agent.status}`}
        open={confirmOpen}
        title={frozen ? `Unfreeze ${agent.id}?` : `Freeze ${agent.id}?`}
        message={
          frozen
            ? 'Its tool calls will go through the normal policy checks again.'
            : 'All of its tool calls will be blocked immediately until someone unfreezes it.'
        }
        confirmLabel={frozen ? 'Unfreeze' : 'Freeze agent'}
        confirmVariant={frozen ? 'primary' : 'dark'}
        withReason={!frozen}
        defaultReason="Manual kill switch from the dashboard"
        pending={action.pending}
        error={action.error}
        onConfirm={(reason) => void confirm(reason)}
        onCancel={() => {
          action.reset();
          setConfirmOpen(false);
        }}
      />
    </Card>
  );
}
