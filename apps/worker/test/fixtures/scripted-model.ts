import type { Question, Usage } from '../../src/inference/inference-client.js';

export const defect = (path: string, line: number, severity: string, claim: string) => ({
  location: { path, startLine: line, endLine: line },
  category: 'logic',
  severity,
  claim,
  trigger: 'Always.',
  evidence: [{ path, startLine: line, endLine: line, observation: 'Shows it.' }],
  consequence: 'It fails.',
  requirement: null,
  openQuestion: null,
});
const {
  severity: _,
  trigger: __,
  requirement: ___,
  ...advice
} = defect('src/orders.ts', 14, 'low', 'Unused parameter.');

/** What the scripted model claims about a changed file. It misses one defect of the orders and that of the average. */
const CLAIMS: Record<string, object> = {
  'src/submit.ts': {
    defects: [defect('src/submit.ts', 4, 'high', 'The form wrongly blocks submission.')],
    advisories: [],
  },
  'src/orders.ts': {
    defects: [
      defect('src/orders.ts', 5, 'critical', 'Anyone can delete an order.'),
      defect('src/orders.ts', 10, 'high', 'An empty list throws.'),
      defect('src/orders.ts', 4, 'critical', 'The owner is ignored.'),
      defect('src/orders.ts', 15, 'low', 'The page size can be negative.'),
      // The file has no such line, so this claim is dropped.
      defect('src/orders.ts', 999, 'low', 'Invented.'),
    ],
    advisories: [{ ...advice, category: 'dead-code' }],
  },
  'shop/average.py': { defects: [], advisories: [] },
};
/** What a person would say about each claim. */
export const DECISIONS: [caseId: string, position: number, defectId: string | null][] = [
  ['submit-unconfirmed', 0, null],
  ['submit-rule-missing', 0, null],
  ['submit-confirmed', 0, 'submit-confirmed-1'],
  ['orders', 0, 'orders-1'],
  ['orders', 1, 'orders-2'],
  ['orders', 2, 'orders-1'],
  ['orders', 3, null],
];

let generation = 0;

export const usage = (): Usage => ({
  generationId: `g-${++generation}`,
  requestedModel: 'lab/model',
  model: 'lab/model-1',
  provider: 'Lab',
  inputTokens: 100,
  cachedInputTokens: null,
  outputTokens: 10,
  cost: 0.01,
  durationMs: 5,
});

/** Answers questions about the smoke dataset without a real model. */
export class ScriptedModel {
  /** The content of every question. */
  asked: string[] = [];
  /** Replaces the answer to a question that contains the text. A list is used up in order. */
  failures: Record<string, Error[]> = {};

  async ask<T>({ content, answer }: Question<T>): Promise<{ answer: T; usage: Usage }> {
    this.asked.push(content);
    for (const [text, errors] of Object.entries(this.failures)) {
      const error = content.includes(text) ? errors.shift() : undefined;
      if (error) throw error;
    }
    return { answer: answer.parse(answerTo(content)) as T, usage: usage() };
  }
}

/** Whether the model is asked to look again, from one side only. */
export const isFocusedLook = (content: string) => content.includes('=== Focus ===');

/** Whether the model is asked what else it must read, before it looks for defects. */
export const isSelection = (content: string) => content.includes('=== Files you can ask for ===') && !isCheck(content);

export const isCheck = (content: string) => content.includes('=== Claims to check ===');

/** The claims that a check asks about, in order. */
export const readClaims = (content: string): { number: number; claim: string }[] =>
  content.split('=== Claims to check ===\n')[1]!.split('\n').map((line) => JSON.parse(line));

/** What a verdict says about a defect that is real. */
export const REAL = { path: 'A user does it.', before: 'It worked.', after: 'It fails.', trigger: 'shown', origin: 'change', harm: 'real', priority: 4 };

/** Whether the model is asked which claims repeat each other. */
export const isDeduplication = (content: string) => content.startsWith('=== Claims ===');

/** Give a verdict on every claim of a check. */
export const answerClaims = (content: string, check: (claim: string) => object) => ({
  verdicts: readClaims(content).map(({ number, claim }) => ({ number, ...REAL, neededNames: [], ...check(claim) })),
});

function answerTo(content: string): object {
  if (content.includes('=== Known defect ===')) return comparePair(content);
  if (isDeduplication(content)) return joinOwnerCheck(content);
  if (isSelection(content)) return { neededFiles: [] };
  if (isFocusedLook(content)) return { defects: [], advisories: [] };
  const path = Object.keys(CLAIMS).find((name) => content.includes(`Diff of "${name}"`))!;
  if (!isCheck(content)) return CLAIMS[path]!;
  const evidence = [{ path, startLine: 1, endLine: 1, observation: 'Decides it.' }];
  return answerClaims(content, (claim) => {
    const verdict = checkClaim(claim, content);
    return { evidence, verdict, question: verdict === 'uncertain' ? 'What is the rule?' : null, neededFiles: [] };
  });
}

/** Two claims about the orders blame the missing owner check. */
function joinOwnerCheck(content: string): object {
  const claims = content.split('\n').slice(1).map((line) => JSON.parse(line) as { number: number; claim: string });
  const numbers = claims.filter(({ claim }) => /Anyone can delete|owner is ignored/.test(claim)).map(({ number }) => number);
  return { groups: [{ numbers, correction: 'Check the owner.', isCertain: true }] };
}

/** Decide from the shown code only, as the three Submit scenarios need it. */
function checkClaim(claim: string, content: string): string {
  if (claim.includes('page size can be negative')) return 'invalid';
  if (!claim.includes('wrongly blocks')) return 'valid';
  if (!content.includes('Requirement:')) return 'uncertain';
  return content.includes('!addressConfirmed') ? 'invalid' : 'valid';
}

/**
 * Compare a report with a known defect. It is wrong twice: it misses that two reports blame the missing owner check,
 * and it matches the page size with the rounding.
 */
function comparePair(content: string): object {
  const same = { rationale: 'The same line.', location: 'yes', rootCause: 'yes', trigger: 'yes', impact: 'yes' };
  const has = (claim: string, cause: string) => content.includes(claim) && content.includes(cause);
  if (has('wrongly blocks', 'does not check whether') || has('An empty list throws', 'the list can be empty'))
    return same;
  if (has('Anyone can delete', 'owner of the order is not checked')) return same;
  if (has('page size can be negative', 'rounded down')) return same;
  if (has('An empty list throws', 'rounded down')) return { ...same, trigger: 'unclear' };
  return { ...same, rationale: 'Another mistake.', rootCause: 'no', impact: 'unclear' };
}
