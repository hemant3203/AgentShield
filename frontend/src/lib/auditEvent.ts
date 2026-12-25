/**
 * Helpers for audit events shared by the Overview live table and the
 * session replay timeline, so both describe a call the same way.
 */
import type { AuditEvent } from '../api/types';
import { formatScore } from './format';
import { layerLabel } from './labels';

/**
 * One line explaining an event: all of its reasons joined with " · ";
 * when the backend gave none, a default per decision
 * ("Policy ok · result scanned (injection 0.02)", "Decided by Policy engine").
 */
export function describeEvent(event: AuditEvent): string {
  if (event.reasons.length > 0) {
    return event.reasons.join(' · ');
  }
  if (event.decision === 'allowed') {
    return event.injection_score !== null
      ? `Policy ok · result scanned (injection ${formatScore(event.injection_score)})`
      : 'Policy ok';
  }
  return `Decided by ${layerLabel(event.layer)}`;
}
