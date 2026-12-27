/**
 * "Expected vs what happened" for a real-life case in the Playground.
 *
 * Two ways to compare, best first:
 *
 * 1. Per call (`calls[].expected_decision`, contract section 9): each call's
 *    decision with all layers on, verified by the backend tests. Compared
 *    exactly with the decision that came back, call by call, so the UI can
 *    put ✓ / ✗ on each call and say which one differed.
 *
 * 2. Sentence fallback, for older backends that send no
 *    `expected_decision`: read the outcome words in the preset's `expected`
 *    sentence (blocked / flagged / held for approval / runs normally) and
 *    check each one happened in at least one call. Conservative: when the
 *    sentence has no outcome word the verdict is `unknown` ("compare
 *    below") rather than a guess.
 *
 * Either way the page also shows the preset's `expected` sentence, so the
 * audience can check the verdict with their own eyes.
 */
import type { Decision, PlaygroundCallResponse, PlaygroundPreset } from '../api/types';
import type { PresetCallResult } from '../hooks/usePresetRun';

/** The decisions a playground call can end with, as the sentence fallback reads them. */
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

/** Every decision in words an audience understands ("pending" is jargon). */
export const DECISION_WORDS: Record<Decision, string> = {
  allowed: 'allowed',
  flagged: 'flagged',
  pending: 'held for approval',
  blocked: 'blocked',
  approved: 'approved',
  denied: 'denied',
  expired: 'expired',
  admin: 'admin action',
};

/** One call of a case, expected decision against the actual one. */
export interface CallExpectation {
  /** 0-based position in the case. */
  index: number;
  expected: Decision;
  /** Null when the call failed or was never sent (the case stopped earlier). */
  actual: Decision | null;
  match: boolean;
}

export type ExpectedComparison =
  | {
      kind: 'per-call';
      verdict: 'match' | 'differs';
      calls: CallExpectation[];
    }
  | {
      kind: 'sentence';
      verdict: 'match' | 'differs' | 'unknown';
      /** Outcome words found in the expected sentence. */
      expected: OutcomeWord[];
      /** Outcomes of the calls, in call order (e.g. ["flagged", "blocked"]). */
      happened: OutcomeWord[];
      /** Expected outcomes that did not happen in any call. */
      missing: OutcomeWord[];
    };

function toOutcome(decision: Decision): OutcomeWord | null {
  return decision === 'allowed' || decision === 'blocked' || decision === 'flagged' || decision === 'pending'
    ? decision
    : null;
}

/** Sentence fallback (older backends): see the file comment. */
export function compareWithSentence(expected: string, responses: PlaygroundCallResponse[]): ExpectedComparison {
  const expectedWords = ORDER.filter((word) => OUTCOME_PATTERNS[word].test(expected));
  const happened = responses.map((r) => toOutcome(r.decision)).filter((w): w is OutcomeWord => w !== null);
  const happenedSet = new Set(happened);
  const missing = expectedWords.filter((word) => !happenedSet.has(word));

  return {
    kind: 'sentence',
    verdict: expectedWords.length === 0 ? 'unknown' : missing.length === 0 ? 'match' : 'differs',
    expected: expectedWords,
    happened,
    missing,
  };
}

/**
 * Compare a finished (or stopped) run with its preset: per call when every
 * call has an `expected_decision`, else by the sentence. A call that failed
 * or was never sent counts as "differs": the case did not tell its story.
 */
export function compareCase(preset: PlaygroundPreset, results: PresetCallResult[]): ExpectedComparison {
  const expectations = preset.calls.map((call) => call.expected_decision);
  if (expectations.length > 0 && expectations.every((d): d is Decision => d !== undefined)) {
    const calls = expectations.map((expected, index): CallExpectation => {
      const actual = results[index]?.response?.decision ?? null;
      return { index, expected, actual, match: actual === expected };
    });
    return { kind: 'per-call', verdict: calls.every((c) => c.match) ? 'match' : 'differs', calls };
  }
  const responses = results.flatMap((r) => (r.response ? [r.response] : []));
  return compareWithSentence(preset.expected, responses);
}
