/**
 * PolicyCard: view and edit one agent's policy.
 *
 * - YAML view: an editable textarea. "Save as vN+1" sends PUT
 *   /v1/agents/{id}/policy; the backend validates the YAML and answers 422
 *   with a readable `detail` that we show right under the editor. Every
 *   saved version is audited server-side (admin.policy_update).
 * - Visual view: a read-only summary of the parsed policy, for people who
 *   do not read YAML (approvers, auditors).
 * The unsaved draft is kept while switching views.
 */
import { useCallback, useState } from 'react';
import { getPolicy, updatePolicy } from '../../api/agents';
import type { ApiError } from '../../api/client';
import type { PolicyDocument, PolicyVersion } from '../../api/types';
import { useAction } from '../../hooks/useAction';
import { useApi } from '../../hooks/useApi';
import { useNow } from '../../hooks/useNow';
import { formatRelative } from '../../lib/format';
import Button, { ButtonLink } from '../Button';
import Card from '../Card';
import ErrorState from '../ErrorState';
import SegmentedControl from '../SegmentedControl';
import Spinner from '../Spinner';

type View = 'visual' | 'yaml';

const VIEW_OPTIONS: { value: View; label: string }[] = [
  { value: 'visual', label: 'Visual' },
  { value: 'yaml', label: 'YAML' },
];

interface PolicyCardProps {
  agentId: string;
  /** Called after a successful save so the registry can show the new version. */
  onSaved?: (policy: PolicyVersion) => void;
}

export default function PolicyCard({ agentId, onSaved }: PolicyCardProps) {
  const [view, setView] = useState<View>('yaml');
  const load = useCallback((signal: AbortSignal) => getPolicy(agentId, signal), [agentId]);
  const policy = useApi(load);
  const current = policy.data;

  // The draft and the "Saved as vN" message live here, not in the editor,
  // so they survive switching between the Visual and YAML views. The draft
  // is tagged with the agent and version it was based on: when either
  // changes (another agent selected, or a save created a new version) the
  // tag no longer matches and the editor shows the saved YAML again.
  const versionKey = current ? `${current.agent_id}@${current.version}` : '';
  const [draft, setDraft] = useState<{ key: string; yaml: string } | null>(null);
  const draftYaml = draft !== null && draft.key === versionKey ? draft.yaml : (current?.yaml ?? '');
  const [saved, setSaved] = useState<{ agentId: string; version: number } | null>(null);
  const savedVersion = saved !== null && saved.agentId === agentId ? saved.version : null;

  const save = useAction((yaml: string) => updatePolicy(agentId, yaml));

  const onSave = async () => {
    const result = await save.run(draftYaml);
    if (result) {
      setSaved({ agentId: result.agent_id, version: result.version });
      policy.setData(result);
      onSaved?.(result);
    }
  };

  const title = (
    <>
      Policy · {agentId}{' '}
      {current && <span className="font-normal text-zinc-600">v{current.version}</span>}
    </>
  );

  return (
    <Card
      title={title}
      className="flex flex-col gap-3.5"
      actions={<SegmentedControl label="Policy view" options={VIEW_OPTIONS} value={view} onChange={setView} />}
    >
      {policy.loading ? (
        <Spinner label="Loading policy…" showLabel />
      ) : policy.error && !current ? (
        <ErrorState error={policy.error} title="Could not load the policy" onRetry={policy.reload} />
      ) : current ? (
        view === 'yaml' ? (
          <YamlEditor
            policy={current}
            draft={draftYaml}
            onDraftChange={(yaml) => {
              setDraft({ key: versionKey, yaml });
              setSaved(null);
              save.reset();
            }}
            onDiscard={() => setDraft(null)}
            onSave={() => void onSave()}
            saving={save.pending}
            saveError={save.error}
            savedVersion={savedVersion}
          />
        ) : (
          <>
            {draftYaml !== current.yaml && (
              <p className="text-[13px] font-semibold">
                You have unsaved YAML changes; this summary shows the saved v{current.version}.
              </p>
            )}
            <PolicySummary doc={current.parsed} />
            <LastEdit policy={current} />
          </>
        )
      ) : null}
    </Card>
  );
}

function LastEdit({ policy }: { policy: PolicyVersion }) {
  const now = useNow(60_000);
  return (
    <p className="text-[13px] text-zinc-600">
      Every change is versioned and written to the audit log. Last edit: {formatRelative(policy.updated_at, now)} by{' '}
      {policy.updated_by}.
    </p>
  );
}

// ---------------------------------------------------------------------------
// YAML editor (controlled: all state is owned by PolicyCard)
// ---------------------------------------------------------------------------

interface YamlEditorProps {
  policy: PolicyVersion;
  draft: string;
  onDraftChange: (yaml: string) => void;
  onDiscard: () => void;
  onSave: () => void;
  saving: boolean;
  saveError: ApiError | null;
  savedVersion: number | null;
}

function YamlEditor({
  policy,
  draft,
  onDraftChange,
  onDiscard,
  onSave,
  saving,
  saveError,
  savedVersion,
}: YamlEditorProps) {
  const dirty = draft !== policy.yaml;

  return (
    <>
      <label htmlFor="policy-yaml" className="sr-only">
        Policy YAML for {policy.agent_id}
      </label>
      <textarea
        id="policy-yaml"
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        spellCheck={false}
        rows={Math.min(24, Math.max(10, draft.split('\n').length + 1))}
        aria-invalid={saveError?.status === 422 || undefined}
        aria-describedby={saveError ? 'policy-error' : undefined}
        className="w-full resize-y rounded-md border border-zinc-300 bg-zinc-100 px-4 py-3.5 font-mono text-[12.5px] leading-5 focus:bg-white"
      />

      {saveError && (
        <div id="policy-error">
          <ErrorState
            error={saveError}
            title={saveError.status === 422 ? 'Policy not saved: invalid YAML' : 'Policy not saved'}
            compact
          />
        </div>
      )}
      {savedVersion !== null && (
        <p role="status" className="rounded-md border border-zinc-900 px-3 py-2 text-[13px] font-semibold">
          Saved as v{savedVersion} · the gateway uses it from the next call.
        </p>
      )}

      <LastEdit policy={policy} />

      <div className="flex flex-wrap gap-2.5">
        <ButtonLink to="/redteam">Test against red-team suite</ButtonLink>
        {dirty && (
          <Button onClick={onDiscard} disabled={saving}>
            Discard changes
          </Button>
        )}
        <Button variant="primary" loading={saving} disabled={!dirty} onClick={onSave}>
          Save as v{policy.version + 1}
        </Button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Visual summary
// ---------------------------------------------------------------------------

function ToolChips({ tools, emptyText }: { tools: string[] | undefined; emptyText: string }) {
  if (!tools || tools.length === 0) {
    return <span className="text-zinc-600">{emptyText}</span>;
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {tools.map((tool) => (
        <code key={tool} className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs">
          {tool}
        </code>
      ))}
    </span>
  );
}

function formatLimitValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ');
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const TAINT_TEXT: Record<string, string> = {
  require_approval: 'outbound tools need human approval',
  deny: 'outbound tools are blocked',
  off: 'no extra restriction',
};

/** Readable rendering of the parsed policy; every row maps to a YAML key. */
function PolicySummary({ doc }: { doc: PolicyDocument }) {
  const limits = Object.entries(doc.limits ?? {});

  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-[180px_1fr]">
      <dt className="font-semibold">Allowed tools</dt>
      <dd>
        <ToolChips tools={doc.allow_tools} emptyText="None: default deny blocks every tool" />
      </dd>

      <dt className="font-semibold">Always denied</dt>
      <dd>
        <ToolChips tools={doc.deny_tools} emptyText="None" />
      </dd>

      <dt className="font-semibold">Always needs a human</dt>
      <dd>
        <ToolChips tools={doc.require_approval} emptyText="None" />
      </dd>

      <dt className="font-semibold">Limits</dt>
      <dd>
        {limits.length === 0 ? (
          <span className="text-zinc-600">No per-tool limits</span>
        ) : (
          <ul className="flex flex-col gap-1">
            {limits.map(([tool, rules]) => (
              <li key={tool}>
                <code className="font-mono text-xs">{tool}</code>:{' '}
                {Object.entries(rules)
                  .map(([key, value]) => `${key.replace(/_/g, ' ')} ${formatLimitValue(value)}`)
                  .join(' · ')}
              </li>
            ))}
          </ul>
        )}
      </dd>

      <dt className="font-semibold">Data loss prevention</dt>
      <dd>
        {doc.data?.block?.length ? `Blocks ${doc.data.block.join(', ')} in any argument` : 'No data types blocked'}
        {doc.data?.bulk_pii_threshold !== undefined &&
          ` · bulk PII alert at ${doc.data.bulk_pii_threshold} emails/phones in one outbound call`}
      </dd>

      <dt className="font-semibold">After a flagged result</dt>
      <dd>
        {doc.taint?.on_flagged_result
          ? (TAINT_TEXT[doc.taint.on_flagged_result] ?? doc.taint.on_flagged_result)
          : 'Default behaviour'}
      </dd>

      <dt className="font-semibold">Rate limit</dt>
      <dd>
        {doc.rate_limit?.calls_per_minute !== undefined ? `${doc.rate_limit.calls_per_minute} calls / minute` : 'None'}
      </dd>

      <dt className="font-semibold">Circuit breaker</dt>
      <dd>
        {doc.breaker?.violations !== undefined
          ? `Freezes the agent after ${doc.breaker.violations} violations in ${doc.breaker.window_min ?? '?'} min`
          : 'Gateway default'}
      </dd>
    </dl>
  );
}
