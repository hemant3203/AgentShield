/**
 * Injection-score thresholds, as configured by default on the backend
 * (docs/architecture.md, result guard): a result scoring at least 0.5 is
 * flagged (wrapped as untrusted data, taints the session) and at least 0.97
 * is quarantined (replaced by a notice).
 *
 * POST /v1/demo/scan does not return the thresholds, only the outcome
 * (`flagged`, `quarantined`), so these are used for drawing the score meter
 * only. The badge always follows the backend's booleans, so a backend with
 * different thresholds still shows the right verdict.
 */
export const INJECTION_FLAG_THRESHOLD = 0.5;
export const INJECTION_QUARANTINE_THRESHOLD = 0.97;
