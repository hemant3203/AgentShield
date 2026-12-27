/**
 * "Expected vs what happened" for a real-life case in the Playground.
 *
 * The contract gives a case's expected outcome only as a sentence
 * (`expected`, e.g. "The poisoned email is flagged and the follow-up email
 * to the outside address is blocked."), not as machine-readable decisions.
 * So we read the outcome words in that sentence (blocked / flagged / held
 * for approval / allowed) and check that each one actually happened in at
 * least one call of the run.
 *
 * This is deliberately simple and conservative:
 * - if the sentence has no outcome word we say "compare yourself" rather
 *   than guess (verdict `unknown`);
 * - both texts are always shown next to the verdict, so the audience can
 *   check it with their own eyes.
 * A structured per-call expected decision in the contract would replace
 * this heuristic.
 */
import type { Decision, PlaygroundCallResponse } from '../api/types';

/** The decisions a playground call can end with, as compared here. */
export type OutcomeWord = Extract<Decision, 'allowed' | 'blocked' | 'flagged' | 'pending'>;

const OUTCOME_PATTERNS: Record<OutcomeWord, RegExp> = {
  blocked: /\b(block(s|ed)?|stop(s|ped)?|denied|refused|prevented)\b/i,
  flagged: /\b(flag(s|ged)?|quarantined?|wrapped)\b/i,
  pending: /\b(approval|held|holds|human)\b/i,
  // Not the bare word "allowed": sentences like "only company.com is
  // allowed" describe a rule, not an outcome.
  allowed: /\b(runs normally|runs as usual|goes through|succeeds|completes)\b/i,
};

/** Order in which outcome words are listed in the verdict line. */
const ORDER: OutcomeWord[] = ['allowed', 'flagged', 'pending', 'blocked'];

export const OUTCOME_LABELS: Record<OutcomeWord, string> = {
  allowed: 'allowed',
  flagged: 'flagged',
  pending: 'held for approval',
  blocked: 'blocked',
};

export interface ExpectedComparison {
  verdict: 'match' | 'differs' | 'unknown';
  /** Outcome words found in the expected sentence. */
  expected: OutcomeWord[];
  /** Outcomes of the calls, in call order (e.g. ["flagged", "blocked"]). */
  happened: OutcomeWord[];
  /** Expected outcomes that did not happen in any call. */
  missing: OutcomeWord[];
}

function toOutcome(decision: Decision): OutcomeWord | null {
  return decision === 'allowed' || decision === 'blocked' || decision === 'flagged' || decision === 'pending'
    ? decision
    : null;
}

export function compareWithExpected(expected: string, responses: PlaygroundCallResponse[]): ExpectedComparison {
  const expectedWords = ORDER.filter((word) => OUTCOME_PATTERNS[word].test(expected));
  const happened = responses.map((r) => toOutcome(r.decision)).filter((w): w is OutcomeWord => w !== null);
  const happenedSet = new Set(happened);
  const missing = expectedWords.filter((word) => !happenedSet.has(word));

  return {
    verdict: expectedWords.length === 0 ? 'unknown' : missing.length === 0 ? 'match' : 'differs',
    expected: expectedWords,
    happened,
    missing,
  };
}
