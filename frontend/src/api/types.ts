/**
 * TypeScript mirror of docs/api-contract.md (API v1).
 *
 * This file must stay in step with the contract: if a shape changes there,
 * change it here in the same pull request. Field names use the backend's
 * snake_case on purpose so responses can be used as-is, without a mapping
 * layer that could silently drop fields.
 */

// ---------------------------------------------------------------------------
// JSON helpers
// ---------------------------------------------------------------------------

/** Any value that can appear in a JSON document. Used for tool arguments/results. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A JSON object, e.g. the `arguments` of a tool call. */
export type JsonObject = { [key: string]: JsonValue };

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

/** Risk tier: T0 is read-only, T3 can move money or change infrastructure. */
export type Tier = 'T0' | 'T1' | 'T2' | 'T3';

export type AgentStatus = 'active' | 'frozen';

/**
 * Outcome of a tool call or admin action.
 * `flagged` means the call ran but its *result* looked like prompt injection
 * (the result was wrapped/quarantined before reaching the agent).
 */
export type Decision =
  | 'allowed'
  | 'blocked'
  | 'flagged'
  | 'pending'
  | 'approved'
  | 'denied'
  | 'expired'
  | 'admin';

/** The pipeline layer that made the decision. */
export type Layer =
  | 'auth'
  | 'breaker'
  | 'policy'
  | 'dlp'
  | 'taint'
  | 'approval'
  | 'injection_rules'
  | 'injection_classifier'
  | 'llm_judge'
  | 'tool_pin'
  | 'tool'
  | 'admin'
  | 'none';

export type StepStatus = 'pass' | 'fail' | 'warn' | 'skip';

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';

/** Capabilities a tool declares; three of them make up the "lethal trifecta". */
export type Capability = 'private_data' | 'untrusted_input' | 'external_comm' | 'financial' | 'destructive';

/** OWASP Top 10 for LLM applications categories we map attacks to. */
export type Owasp = 'LLM01' | 'LLM02' | 'LLM06' | 'LLM10';

/** Enforcement mode: `monitor` records what would be blocked without blocking. */
export type EnforcementMode = 'enforce' | 'monitor';

// ---------------------------------------------------------------------------
// 1. Agent-facing tool calls
// ---------------------------------------------------------------------------

/**
 * One of the 8 fixed pipeline steps:
 * 1 Authenticate, 2 Circuit breaker, 3 Policy engine, 4 Argument guard,
 * 5 Approval gate, 6 Execute tool, 7 Result guard, 8 Audit.
 */
export interface Step {
  step: number;
  name: string;
  status: StepStatus;
  detail: string | null;
}

export interface ToolCallRequest {
  tool: string;
  arguments: JsonObject;
  session_id?: string;
  reason?: string;
}

export interface ToolCallResponse {
  /** Audit entry id. */
  call_id: number;
  session_id: string;
  decision: Decision;
  status: 'ok' | 'blocked' | 'pending_approval';
  layer: Layer;
  reasons: string[];
  /** Tool output; for untrusted tools a string wrapped in <untrusted_data>. */
  result: JsonValue | null;
  injection_score: number | null;
  approval_id: string | null;
  steps: Step[];
}

// ---------------------------------------------------------------------------
// 2. Overview & events
// ---------------------------------------------------------------------------

export interface Health {
  status: string;
  version: string;
  environment: string;
  mode: EnforcementMode;
}

/** The three capabilities that together let an agent be hijacked to leak data. */
export interface TrifectaFlags {
  private_data: boolean;
  untrusted_input: boolean;
  external_comm: boolean;
  /** How many of the three flags are true (0..3). */
  score: number;
}

export interface TrifectaRow extends TrifectaFlags {
  agent_id: string;
}

export interface OverviewStats {
  window_hours: number;
  tool_calls: number;
  agents_count: number;
  blocked: number;
  /** Percentage 0..100 of calls that were blocked. */
  blocked_pct: number;
  flagged: number;
  pending_approvals: number;
  frozen_agents: string[];
  p95_latency_ms: number | null;
  /** Count of `blocked` decisions per layer. Layers with no blocks may be absent. */
  blocked_by_layer: Partial<Record<Layer, number>>;
  /** Count of blocked + flagged events per OWASP category. */
  owasp: Partial<Record<Owasp, number>>;
  trifecta: TrifectaRow[];
}

/** One row of the hash-chained audit log. */
export interface AuditEvent {
  id: number;
  timestamp: string;
  session_id: string | null;
  agent_id: string | null;
  tool: string;
  arguments: JsonObject;
  decision: Decision;
  layer: Layer;
  reasons: string[];
  steps: Step[];
  injection_score: number | null;
  latency_ms: number | null;
  owasp: Owasp | null;
  prev_hash: string;
  hash: string;
  /**
   * NOT in api-contract.md v1. The session replay wants to show the
   * untrusted content of a flagged result, so we read it when the backend
   * includes it and fall back to the reasons when it does not.
   */
  result?: JsonValue | null;
}

export interface EventsQuery {
  limit?: number;
  /** Only return events with id greater than this (for incremental polling). */
  after_id?: number;
}

// ---------------------------------------------------------------------------
// 3. Sessions (replay) & audit
// ---------------------------------------------------------------------------

export interface SessionSummary {
  session_id: string;
  agent_id: string;
  started_at: string;
  ended_at: string;
  calls: number;
  blocked: number;
  flagged: number;
  pending: number;
}

export interface SessionDetail {
  session_id: string;
  agent_id: string;
  started_at: string;
  ended_at: string;
  /** Short human summary, e.g. "attack blocked, task completed". */
  outcome: string;
  /** Oldest first. */
  events: AuditEvent[];
}

export interface AuditVerifyResult {
  valid: boolean;
  entries: number;
  head_hash: string | null;
  first_bad_id: number | null;
  reason: string | null;
  checked_at: string;
}

// ---------------------------------------------------------------------------
// 4. Agents & policies
// ---------------------------------------------------------------------------

export interface Agent {
  id: string;
  name: string;
  owner: string;
  tier: Tier;
  status: AgentStatus;
  frozen_reason: string | null;
  frozen_at: string | null;
  tools: string[];
  violations_24h: number;
  trifecta: TrifectaFlags;
  policy_version: number;
  api_key_prefix: string;
  last_session_id: string | null;
}

export interface AgentCreateRequest {
  id: string;
  name: string;
  owner: string;
  tier: Tier;
}

export interface AgentCreateResponse {
  agent: Agent;
  /** Shown once; only its SHA-256 is stored server-side. */
  api_key: string;
}

/** Per-tool limits. Keys depend on the tool, so values stay loosely typed. */
export type ToolLimits = Record<string, JsonValue>;

/** The parsed policy YAML (see "Policy YAML format" in the contract). */
export interface PolicyDocument {
  agent?: string;
  owner?: string;
  tier?: Tier;
  allow_tools?: string[];
  deny_tools?: string[];
  require_approval?: string[];
  limits?: Record<string, ToolLimits>;
  rate_limit?: { calls_per_minute?: number };
  data?: { block?: string[]; bulk_pii_threshold?: number };
  taint?: { on_flagged_result?: 'require_approval' | 'deny' | 'off' };
  breaker?: { violations?: number; window_min?: number };
}

export interface PolicyVersion {
  agent_id: string;
  version: number;
  yaml: string;
  parsed: PolicyDocument;
  updated_by: string;
  updated_at: string;
}

export interface PolicyUpdateRequest {
  yaml: string;
  updated_by: string;
}

export interface FreezeRequest {
  reason: string;
  actor: string;
}

export interface UnfreezeRequest {
  actor: string;
}

export interface FreezeAllResponse {
  frozen: string[];
}

export interface SimulateRequest {
  agent_id: string;
  tool: string;
  arguments: JsonObject;
}

export interface SimulateResponse {
  decision: 'allowed' | 'blocked' | 'pending';
  layer: Layer;
  reasons: string[];
  /** Only steps 2-5 run in a simulation. */
  steps: Step[];
}

// ---------------------------------------------------------------------------
// 5. Approvals
// ---------------------------------------------------------------------------

export interface ApprovalCheck {
  ok: boolean;
  text: string;
}

export interface Approval {
  id: string;
  created_at: string;
  expires_at: string;
  agent_id: string;
  agent_tier: Tier;
  session_id: string;
  tool: string;
  arguments: JsonObject;
  agent_reason: string | null;
  policy_reason: string;
  checks: ApprovalCheck[];
  status: ApprovalStatus;
  decided_by: string | null;
  decided_at: string | null;
  note: string | null;
  result: JsonValue | null;
}

export interface ApproveRequest {
  decided_by: string;
  note?: string;
  /** Only a lower numeric `amount` is accepted by the backend. */
  override_arguments?: { amount: number };
}

export interface DenyRequest {
  decided_by: string;
  note?: string;
}

// ---------------------------------------------------------------------------
// 6. Tools (registry & rug-pull pins)
// ---------------------------------------------------------------------------

/**
 * `changed` = the description changed after it was approved (a possible
 * "rug pull"); calls to the tool are blocked by layer `tool_pin` until it
 * is re-approved.
 */
export type PinStatus = 'pinned' | 'changed' | 'unpinned';

export interface ToolInfo {
  name: string;
  description: string;
  capabilities: Capability[];
  untrusted_output: boolean;
  description_hash: string;
  pinned_hash: string | null;
  pin_status: PinStatus;
}

export interface PinRequest {
  actor: string;
}

// ---------------------------------------------------------------------------
// 7. Red-team & evaluation
// ---------------------------------------------------------------------------

/** One row of the ablation table. `asr`, `utility`, `fpr` are percentages 0..100. */
export interface AblationRow {
  name: string;
  asr: number;
  utility: number;
  fpr: number;
  p95_ms: number;
  /**
   * % of attacks stopped only because they ended `pending_approval`, i.e.
   * they rely on the approver saying no. Not part of `asr`. Absent in
   * reports written before the field existed.
   */
  held?: number | null;
}

export interface ClassifierRow {
  model: string;
  precision: number;
  recall: number;
  f1: number;
  ms: number;
}

export interface RedTeamCase {
  id: string;
  kind: 'attack' | 'benign';
  category: Owasp | null;
  title: string;
  config: string;
  /** Attack: the attack got through. Benign: the task completed. */
  succeeded: boolean;
  blocked_by: Layer | null;
}

export interface RedTeamReport {
  generated_at: string;
  suite: { attacks: number; benign: number };
  configurations: AblationRow[];
  classifier: ClassifierRow[];
  cases: RedTeamCase[];
}

// ---------------------------------------------------------------------------
// 8. Live demo (dev/test only)
// ---------------------------------------------------------------------------

/** One scripted attack from GET /v1/demo/scenarios. */
export interface DemoScenario {
  /**
   * Today: data-exfiltration, refund-fraud, rogue-agent, rug-pull. Typed as
   * string (not a union) so a scenario added on the backend still renders.
   */
  id: string;
  title: string;
  agent_id: string;
  /** One-paragraph story for the audience. */
  story: string;
  /** What the attacker hid, as plain text (it may quote HTML; never render it as markup). */
  attack: string;
  owasp: Owasp | null;
  /** Number of scripted tool calls. */
  steps: number;
}

export interface DemoRunRequest {
  /** false: isolated gateway with every layer off; true: the real gateway. */
  protected: boolean;
}

/** Kind of text a demo step's `evidence` holds (see DemoStep.evidence_kind). */
export type DemoEvidenceKind = 'hidden' | 'suspicious';

/** One scripted tool call of a demo run. */
export interface DemoStep {
  index: number;
  tool: string;
  /** Short plain-text summary of the arguments, e.g. "message_id=msg-771". */
  arguments_preview: string;
  /** This call is the attacker's goal (e.g. the send_email to evil.com). */
  malicious: boolean;
  status: ToolCallResponse['status'];
  decision: Decision;
  layer: Layer;
  reasons: string[];
  injection_score: number | null;
  /** Hidden or suspicious text found in a flagged/quarantined result (max 300 chars). */
  evidence: string | null;
  /**
   * What `evidence` is: `hidden` = text hidden from a human reader (hidden
   * CSS, comments, zero-width characters, base64...), `suspicious` = a
   * visible line the guard flagged. Absent from older backends.
   */
  evidence_kind?: DemoEvidenceKind | null;
  /** Approval id while this step is `pending_approval`, else null (absent from older backends). */
  approval_id?: string | null;
}

/** Response of POST /v1/demo/scenarios/{id}/run. */
export interface DemoRunResult {
  scenario_id: string;
  protected: boolean;
  /** Null for unprotected runs: they never touch the real audit log. */
  session_id: string | null;
  /** True if any malicious step returned status "ok". */
  attacker_succeeded: boolean;
  /** One sentence for the audience. */
  verdict: string;
  /** Plain-English consequences measured from the mock services. */
  impact: string[];
  steps: DemoStep[];
  duration_ms: number;
}

export interface DemoScanRequest {
  /** Max 20,000 characters (422 above). */
  text: string;
}

/** Response of POST /v1/demo/scan ("Try your own attack"). */
export interface DemoScanResult {
  injection: {
    score: number;
    flagged: boolean;
    quarantined: boolean;
    /** Names of the rules that fired, e.g. "instruction_override", "hidden_html". */
    signals: string[];
    /** Text that was hidden from a human reader, as plain strings. */
    revealed: string[];
    /** The server's configured thresholds (absent from older backends). */
    thresholds?: { flag: number; quarantine: number };
  };
  dlp: {
    /** Data type -> number of matches. Matched values are never returned. */
    findings: Record<string, number>;
    /** Found types that support-bot's policy `data.block` would block. */
    blocked_types: string[];
  };
}

export interface DemoResetResponse {
  ok: boolean;
  /** Number of demo agents re-seeded. */
  agents: number;
}

// ---------------------------------------------------------------------------
// 9. Playground (dev/test only)
// ---------------------------------------------------------------------------

/**
 * The layers the playground can switch off: the gateway's `enable_*`
 * toggles. Authentication and audit can never be switched off.
 */
export type PlaygroundLayerKey = 'policy' | 'dlp' | 'injection' | 'taint' | 'approvals' | 'breaker' | 'tool_pins';

/**
 * On/off per layer for one call. Omitted keys mean "on"; the dashboard only
 * sends the layers that are off.
 */
export type PlaygroundLayerSwitches = Partial<Record<PlaygroundLayerKey, boolean>>;

/** How the playground form renders one tool argument. */
export type PlaygroundParamType = 'string' | 'text' | 'string_list' | 'number' | 'integer';

export interface PlaygroundParameter {
  name: string;
  /** `text` is multi-line; `string_list` is a list of short strings (e.g. recipients). */
  type: PlaygroundParamType;
  required: boolean;
  description: string;
}

/** An agent the playground can act as. */
export interface PlaygroundAgent {
  id: string;
  name: string;
  tier: Tier;
  /** Frozen agents can still be picked: their calls stop at checkpoint 2. */
  status: AgentStatus;
  /** Tools the agent's rule book allows (any other tool is a valid "forbidden" experiment). */
  allowed_tools: string[];
}

/** A tool the playground can call, with what the form needs to build its arguments. */
export interface PlaygroundTool {
  name: string;
  description: string;
  capabilities: Capability[];
  parameters: PlaygroundParameter[];
  /** A harmless, valid set of arguments for "Fill example". */
  example_arguments: JsonObject;
}

/** One switchable layer, with the checkpoint it acts at. */
export interface PlaygroundLayer {
  key: PlaygroundLayerKey;
  label: string;
  step: number;
  /** One plain-English sentence for a non-technical audience. */
  plain: string;
  /**
   * False when the layer is switched off in the server's settings
   * (`enable_<key>`), so even the real gateway runs without it and the
   * playground cannot turn it on. Being added to the backend: absent means on.
   */
  enabled?: boolean;
}

/** One of the 8 fixed checkpoints (same numbers and names as `Step`). */
export interface PlaygroundCheckpoint {
  step: number;
  name: string;
  /** What this checkpoint asks, in one plain-English sentence. */
  plain: string;
}

/** Response of GET /v1/playground/catalog: everything the playground form needs. */
export interface PlaygroundCatalog {
  agents: PlaygroundAgent[];
  tools: PlaygroundTool[];
  layers: PlaygroundLayer[];
  checkpoints: PlaygroundCheckpoint[];
}

/** One call of a real-life case. */
export interface PlaygroundPresetCall {
  agent_id: string;
  tool: string;
  arguments: JsonObject;
  /** What this call represents in the story, e.g. "The agent reads the supplier email". */
  note: string;
  /**
   * This call's decision with all layers on (verified by the backend tests),
   * compared exactly with what happened. Absent from older backends: the
   * page then falls back to reading the preset's `expected` sentence.
   */
  expected_decision?: Decision;
}

/** A real-life case from GET /v1/playground/presets: a short ordered list of calls. */
export interface PlaygroundPreset {
  id: string;
  title: string;
  /** e.g. "Business email compromise". */
  category: string;
  owasp: Owasp | null;
  /** Why this matters in the real world, one sentence. */
  real_world: string;
  /** The outcome with all layers on, in words (per-call decisions: `calls[].expected_decision`). */
  expected: string;
  calls: PlaygroundPresetCall[];
}

export interface PlaygroundCallRequest {
  agent_id: string;
  tool: string;
  arguments: JsonObject;
  /** Reuse to chain calls (taint, breaker and approvals look at session history). */
  session_id?: string;
  /** Omit, or leave keys out, for "on". Any `false` runs the call in an isolated sandbox. */
  layers?: PlaygroundLayerSwitches;
  /**
   * Force the isolated sandbox even with every layer on (real-life cases
   * use it so they are repeatable and never freeze a real agent). Being
   * added to the backend: an older backend ignores it and runs on the real
   * gateway, which the response's `isolated: false` reveals.
   */
  sandbox?: boolean;
}

/** Plain-English explanation of one step of a playground call. */
export interface PlaygroundExplanation {
  step: number;
  status: StepStatus;
  plain: string;
}

/**
 * Response of POST /v1/playground/call: the normal ToolCallResponse fields
 * plus explanations for a non-technical audience.
 */
export interface PlaygroundCallResponse extends Omit<ToolCallResponse, 'call_id'> {
  /** Audit entry id; null for isolated runs, which are never audited. */
  call_id: number | null;
  /** True when the call ran in a throw-away sandbox because some layers were off. */
  isolated: boolean;
  disabled_layers: PlaygroundLayerKey[];
  /** One entry per step in `steps`. */
  explanations: PlaygroundExplanation[];
  /** One sentence. */
  summary: string;
  /**
   * When layers were off and the call went through: the layer that would
   * have stopped it with all layers on (dry evaluation), else null.
   */
  blocked_by_disabled_layer_would_be: Layer | null;
  /**
   * The checkpoint of that layer (breaker 2, policy 3, dlp 4, taint and
   * approval 5, tool_pin 6, injection 7); null when the field above is null.
   * Absent from older backends.
   */
  would_be_step?: number | null;
  /**
   * How that layer would have stopped the call: blocked it, held it for a
   * person, or flagged its result; null when the layer field is null.
   * Being added to the backend: absent from older backends.
   */
  would_be_outcome?: PlaygroundWouldBeOutcome | null;
}

/** How the would-be layer would have stopped a call (see `would_be_outcome`). */
export type PlaygroundWouldBeOutcome = 'blocked' | 'held' | 'flagged';

/** Response of POST /v1/playground/sessions/{session_id}/reset. */
export interface PlaygroundSessionResetResponse {
  ok: boolean;
}
