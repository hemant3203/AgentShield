/**
 * RegisterAgentModal: register a new agent (POST /v1/agents).
 *
 * The backend returns the agent's API key exactly once and stores only its
 * SHA-256, so the second step of this dialog shows the key with a copy
 * button and cannot be dismissed by Escape or a backdrop click: the user
 * must confirm they stored it. The new agent starts with a deny-all policy.
 */
import { useState, type FormEvent } from 'react';
import { createAgent } from '../../api/agents';
import type { Agent, Tier } from '../../api/types';
import { useAction } from '../../hooks/useAction';
import { logger } from '../../lib/logger';
import Button from '../Button';
import ErrorState from '../ErrorState';
import Modal from '../Modal';

const TIERS: { value: Tier; label: string }[] = [
  { value: 'T0', label: 'T0 · read-only' },
  { value: 'T1', label: 'T1 · low risk' },
  { value: 'T2', label: 'T2 · talks to customers' },
  { value: 'T3', label: 'T3 · moves money / changes infra' },
];

/** Lowercase slug, the same shape as the existing ids (support-bot, billing-agent). */
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,62}$/;

interface RegisterAgentModalProps {
  open: boolean;
  onClose: () => void;
  onRegistered: (agent: Agent) => void;
}

export default function RegisterAgentModal({ open, onClose, onRegistered }: RegisterAgentModalProps) {
  const [form, setForm] = useState({ id: '', name: '', owner: '', tier: 'T1' as Tier });
  const [created, setCreated] = useState<{ agent: Agent; apiKey: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useAction(createAgent);

  const idInvalid = form.id !== '' && !ID_PATTERN.test(form.id);
  const canSubmit = ID_PATTERN.test(form.id) && form.name.trim() !== '' && form.owner.trim() !== '';

  // Called on every close: drops the one-time API key from component state
  // AND from useAction's last result, so it does not linger in memory.
  const reset = () => {
    setForm({ id: '', name: '', owner: '', tier: 'T1' });
    setCreated(null);
    setCopied(false);
    create.reset();
  };

  const close = () => {
    if (created) {
      onRegistered(created.agent);
    }
    reset();
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await create.run({ id: form.id, name: form.name.trim(), owner: form.owner.trim(), tier: form.tier });
    if (result) {
      setCreated({ agent: result.agent, apiKey: result.api_key });
    }
  };

  const copyKey = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.apiKey);
      setCopied(true);
    } catch (err) {
      // Clipboard access can be denied (http origin, permissions); the key
      // is still selectable on screen.
      logger.warn('Could not copy the API key to the clipboard', err);
    }
  };

  if (created) {
    return (
      <Modal
        // Distinct keys: the form dialog unmounts (returning focus) and the
        // key dialog mounts fresh, so focus moves into the new step.
        key="key-step"
        open={open}
        title={`${created.agent.id} registered`}
        onClose={close}
        dismissible={false}
        footer={
          <Button variant="primary" onClick={close}>
            I have stored the key
          </Button>
        }
      >
        <p>
          This is the agent&apos;s API key. <b>It is shown only once</b>; AgentShield stores only its hash. Put it in
          the agent&apos;s secret store now.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <code
            className="min-w-0 flex-1 select-all break-all rounded-md bg-zinc-100 px-3 py-2.5 font-mono text-[13px]"
            aria-label="API key"
          >
            {created.apiKey}
          </code>
          <Button onClick={() => void copyKey()}>{copied ? 'Copied ✓' : 'Copy'}</Button>
        </div>
        <p className="text-[13px] text-zinc-600">
          The new agent starts with a deny-all policy. Allow its tools in the policy editor before it goes live.
        </p>
      </Modal>
    );
  }

  return (
    <Modal key="form-step" open={open} title="Register agent" onClose={close} dismissible={!create.pending}>
      <form id="register-agent" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
          Agent id
          <input
            required
            value={form.id}
            onChange={(e) => setForm({ ...form, id: e.target.value.trim().toLowerCase() })}
            placeholder="e.g. hr-assistant"
            aria-invalid={idInvalid || undefined}
            aria-describedby="agent-id-hint"
            className="min-h-touch rounded-md border border-zinc-400 px-3 font-mono font-normal"
          />
          <span id="agent-id-hint" className={`font-normal ${idInvalid ? 'text-zinc-900' : 'text-zinc-600'}`}>
            {idInvalid
              ? 'Use 2–63 lowercase letters, digits, - or _, starting with a letter or digit.'
              : 'Lowercase, used in policies and the audit log. Cannot be changed later.'}
          </span>
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
          Display name
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="e.g. HR assistant"
            className="min-h-touch rounded-md border border-zinc-400 px-3 font-normal"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
          Owner (team accountable for it)
          <input
            required
            value={form.owner}
            onChange={(e) => setForm({ ...form, owner: e.target.value })}
            placeholder="e.g. people-team"
            className="min-h-touch rounded-md border border-zinc-400 px-3 font-normal"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
          Risk tier
          <select
            value={form.tier}
            onChange={(e) => setForm({ ...form, tier: e.target.value as Tier })}
            className="min-h-touch rounded-md border border-zinc-400 bg-white px-3 font-normal"
          >
            {TIERS.map((tier) => (
              <option key={tier.value} value={tier.value}>
                {tier.label}
              </option>
            ))}
          </select>
        </label>

        {create.error && <ErrorState error={create.error} title="Could not register the agent" compact />}

        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={close} disabled={create.pending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={create.pending} disabled={!canSubmit}>
            Register agent
          </Button>
        </div>
      </form>
    </Modal>
  );
}
