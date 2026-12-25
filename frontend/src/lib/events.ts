/**
 * Minimal in-app notifications between components that do not share state.
 *
 * Example: after approving a request on the Approvals screen, the sidebar's
 * pending badge should update now, not at its next 15s poll. Using a DOM
 * event avoids adding a global store for this one need.
 */
const APPROVALS_CHANGED = 'agentshield:approvals-changed';

/** Tell listeners that an approval was decided (approved / denied). */
export function notifyApprovalsChanged(): void {
  window.dispatchEvent(new Event(APPROVALS_CHANGED));
}

/** Subscribe to approval changes; returns the unsubscribe function. */
export function onApprovalsChanged(listener: () => void): () => void {
  window.addEventListener(APPROVALS_CHANGED, listener);
  return () => window.removeEventListener(APPROVALS_CHANGED, listener);
}
