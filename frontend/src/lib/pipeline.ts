/**
 * The 8 fixed steps every tool call passes through (see docs/architecture.md).
 * Used by the step list on the replay and simulator screens (to show steps
 * the backend did not report as "not run") and by the Architecture page.
 */
export interface PipelineStep {
  step: number;
  name: string;
  /** One-line description shown on the architecture diagram. */
  summary: string;
  /** Dashboard route that shows this step in action, if any. */
  to?: string;
}

export const PIPELINE_STEPS: PipelineStep[] = [
  { step: 1, name: 'Authenticate', summary: 'API key → agent, owner, tier' },
  { step: 2, name: 'Circuit breaker', summary: 'agent frozen? stop here', to: '/agents' },
  { step: 3, name: 'Policy engine', summary: 'allow · deny · needs approval', to: '/agents' },
  { step: 4, name: 'Argument guard (DLP)', summary: 'PII, secrets, data sent outside' },
  { step: 5, name: 'Approval gate', summary: 'high-risk action → ask a human', to: '/approvals' },
  { step: 6, name: 'Execute tool', summary: 'the agent never holds tool credentials' },
  { step: 7, name: 'Result guard', summary: 'prompt-injection scan + spotlighting', to: '/sessions' },
  { step: 8, name: 'Audit log', summary: 'SHA-256 hash chain, tamper-evident', to: '/sessions' },
];
