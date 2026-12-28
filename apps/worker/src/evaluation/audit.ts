import type { Decision, Judgment } from './run-record.js';
import type { Rate } from './score.js';

/** How often a judge was wrong, measured on the same pairs that a person decided (experiments.md, section 1.3). */
export interface Audit {
  model: string;
  promptVersion: string;
  searchRules: string;
  /** The pairs that the judge answered and a person decided. */
  pairs: number;
  /** Of the pairs that the judge matched, those that the person did not. */
  falseMatches: Rate;
  /** Of the pairs that the judge told apart, those that the person matched. */
  missedMatches: Rate;
  undecided: Rate;
  failed: number;
  /** Of the matches of the person, those that the search did not offer to the judge. This is no error of the judge. */
  notFound: Rate;
  disagreements: { findingId: string; defectId: string; judge: string; person: string }[];
}

/** Compare the newest judgment of each judge about each run with the decisions of people. */
export function auditJudges(judged: { judgments: Judgment[]; decisions: Decision[] }[]): Audit[] {
  const groups = new Map<string, { judgment: Judgment; decisions: Decision[] }[]>();
  for (const { judgments, decisions } of judged) {
    const human = decisions.filter(({ decidedBy }) => decidedBy === 'human');
    const newest = new Map<string, Judgment>();
    for (const one of judgments.toSorted((a, b) => (a.startedAt < b.startedAt ? -1 : 1))) {
      newest.set(JSON.stringify([one.model, one.promptVersion, one.searchRules]), one);
    }
    for (const [key, judgment] of newest) {
      groups.set(key, [...(groups.get(key) ?? []), { judgment, decisions: human }]);
    }
  }
  return [...groups.values()].map(auditOne);
}

function auditOne(judged: { judgment: Judgment; decisions: Decision[] }[]): Audit {
  const { model, promptVersion, searchRules } = judged[0]!.judgment;
  const compared = judged.flatMap(({ judgment, decisions }) => {
    const byFinding = new Map(decisions.map((decision) => [decision.findingId, decision]));
    return judgment.pairs.flatMap((pair) => {
      const decision = byFinding.get(pair.findingId);
      if (!decision) return [];
      return [{ ...pair, decision, isMatch: decision.verdict === 'match' && decision.defectId === pair.defectId }];
    });
  });
  const matches = judged.flatMap(({ judgment, decisions }) =>
    decisions.flatMap((decision) =>
      decision.verdict === 'match'
        ? [judgment.pairs.some((pair) => pair.findingId === decision.findingId && pair.defectId === decision.defectId)]
        : [],
    ),
  );
  const answered = compared.filter(({ result }) => result !== 'failed');
  const matched = answered.filter(({ result }) => result === 'match');
  const distinct = answered.filter(({ result }) => result === 'distinct');
  const falseMatches = matched.filter(({ isMatch }) => !isMatch);
  const missedMatches = distinct.filter(({ isMatch }) => isMatch);
  const rate = (count: number, of: number): Rate => ({ value: of === 0 ? null : count / of, of, count });
  return {
    ...{ model, promptVersion, searchRules, pairs: answered.length },
    falseMatches: rate(falseMatches.length, matched.length),
    missedMatches: rate(missedMatches.length, distinct.length),
    undecided: rate(answered.length - matched.length - distinct.length, answered.length),
    failed: compared.length - answered.length,
    notFound: rate(matches.filter((wasOffered) => !wasOffered).length, matches.length),
    disagreements: [...falseMatches, ...missedMatches].map(({ findingId, defectId, answer, decision }) => ({
      ...{ findingId, defectId, judge: answer?.rationale ?? '', person: decision.rationale },
    })),
  };
}
