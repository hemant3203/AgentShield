/**
 * Default injection-score thresholds of the backend (docs/architecture.md,
 * result guard): a result scoring at least 0.5 is flagged (wrapped as
 * untrusted data, taints the session) and at least 0.97 is quarantined
 * (replaced by a notice).
 *
 * POST /v1/demo/scan returns the server's real thresholds in
 * `injection.thresholds`; these defaults are only a fallback for drawing the
 * score meter against an older backend that does not send them. The badge
 * always follows the backend's `flagged` / `quarantined` booleans.
 */
export const INJECTION_FLAG_THRESHOLD = 0.5;
export const INJECTION_QUARANTINE_THRESHOLD = 0.97;
