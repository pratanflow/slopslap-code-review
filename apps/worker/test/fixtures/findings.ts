import type { AdvisoryCandidate, DefectCandidate } from '../../src/pipeline/candidate-prompt.js';

export const divisionLine = { path: 'src/pay.ts', startLine: 5, endLine: 5 };

export const defect = (severity: DefectCandidate['severity'], claim = `A ${severity} problem.`): DefectCandidate => ({
  location: divisionLine,
  category: 'edge-case',
  severity,
  claim,
  trigger: 'count is 0.',
  evidence: [{ ...divisionLine, observation: 'Divides by count.' }],
  consequence: 'The average is not a number.',
  requirement: null,
  openQuestion: null,
});

export const advisory = (claim: string): AdvisoryCandidate => ({
  location: { path: 'src/pay.ts', startLine: 1, endLine: 3 },
  category: 'duplicated-logic',
  claim,
  evidence: [{ ...divisionLine, observation: 'Repeats the rule.' }],
  consequence: 'The rule must change in two places.',
  openQuestion: null,
});
