/**
 * DecisionBadge: shows a gateway Decision with the wireframe badge style
 * (BLOCKED solid dark, FLAGGED outlined, PENDING dashed, ALLOWED light grey).
 */
import type { Decision } from '../api/types';
import Badge, { type BadgeVariant } from './Badge';

const DECISION_VARIANT: Record<Decision, BadgeVariant> = {
  blocked: 'solid',
  denied: 'solid',
  flagged: 'outline',
  admin: 'outline',
  pending: 'dashed',
  expired: 'dashed',
  allowed: 'muted',
  approved: 'muted',
};

interface DecisionBadgeProps {
  decision: Decision;
  /** Optional extra text, e.g. "PENDING · 14:32 LEFT". */
  suffix?: string;
}

export default function DecisionBadge({ decision, suffix }: DecisionBadgeProps) {
  return (
    <Badge variant={DECISION_VARIANT[decision]}>
      {decision}
      {suffix ? ` · ${suffix}` : ''}
    </Badge>
  );
}
