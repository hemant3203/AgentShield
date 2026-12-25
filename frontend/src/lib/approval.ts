/**
 * Helpers that turn an approval request's raw tool arguments into the short
 * human summaries the wireframes use ("issue_refund ₹5,000",
 * "send_email to 40 recipients").
 */
import type { Approval, JsonObject } from '../api/types';
import { formatInr } from './format';

/** The numeric `amount` argument, if the tool call has one (refunds, payments). */
export function getAmount(args: JsonObject): number | null {
  const amount = args.amount;
  return typeof amount === 'number' && Number.isFinite(amount) ? amount : null;
}

/** Number of recipients for email-like tools (`to` may be a string or a list). */
function getRecipientCount(args: JsonObject): number | null {
  const to = args.to;
  if (Array.isArray(to)) return to.length;
  if (typeof to === 'string') return 1;
  return null;
}

/** "issue_refund ₹5,000", "send_email to 40 recipients", or just the tool name. */
export function describeAction(approval: Pick<Approval, 'tool' | 'arguments'>): string {
  const amount = getAmount(approval.arguments);
  if (amount !== null) {
    return `${approval.tool} ${formatInr(amount)}`;
  }
  const recipients = getRecipientCount(approval.arguments);
  if (recipients !== null) {
    return `${approval.tool} to ${recipients} recipient${recipients === 1 ? '' : 's'}`;
  }
  return approval.tool;
}

/** Milliseconds until the approval expires (negative once expired). */
export function msUntilExpiry(approval: Pick<Approval, 'expires_at'>, now: number): number {
  return new Date(approval.expires_at).getTime() - now;
}

/** Plain-English verbs for known tools, used in "billing-agent wants to issue a refund". */
const TOOL_VERBS: Record<string, string> = {
  issue_refund: 'issue a refund',
  send_email: 'send an email',
  reply_ticket: 'reply to a ticket',
  delete_user: 'delete a user',
  export_db: 'export the database',
  fetch_url: 'fetch a web page',
  search_customers: 'search customers',
};

/** "billing-agent wants to issue a refund" */
export function describeRequest(approval: Pick<Approval, 'agent_id' | 'tool'>): string {
  const verb = TOOL_VERBS[approval.tool] ?? `call ${approval.tool}`;
  return `${approval.agent_id} wants to ${verb}`;
}
