import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Question } from '../src/inference/inference-client.js';
import type { AdvisoryCandidate, DefectCandidate } from '../src/pipeline/candidate-prompt.js';
import {
  DUPLICATE_INSTRUCTIONS,
  DUPLICATE_PROMPT_VERSION,
  findDuplicates,
  type ReportedClaim,
} from '../src/pipeline/find-duplicates.js';
import { defect, usage } from './fixtures/scripted-model.js';

const { severity: _, trigger: __, requirement: ___, ...advice } = defect('src/a.ts', 1, 'low', 'Advice');
const advisory = { ...advice, category: 'dead-code' } as AdvisoryCandidate;

/** Named by their position: c1, c2, and so on. */
const claims = (...list: (Partial<ReportedClaim> & { severity?: string })[]): ReportedClaim[] =>
  list.map(({ severity = 'medium', ...rest }, i) => ({
    ...{ id: `c${i + 1}`, outcome: 'valid', isDismissed: false },
    candidate: defect(`src/${i + 1}.ts`, 1, severity, `Claim ${i + 1}`) as DefectCandidate,
    ...rest,
  }));

const questions: Question<any>[] = [];
async function find(list: ReportedClaim[], ...groups: { numbers: number[]; isCertain?: boolean }[]) {
  questions.length = 0;
  const ask = async (question: Question<any>) => {
    questions.push(question);
    const answer = { groups: groups.map((group) => ({ correction: 'Fix it.', isCertain: true, ...group })) };
    return { answer: question.answer.parse(answer), usage: usage() };
  };
  const found = await findDuplicates(list, 'lab/model', { ask }, new AbortController().signal);
  return Object.fromEntries(found.map(({ id, duplicateOfId }) => [id, duplicateOfId]));
}

describe('FR-VERIFY-001: report each problem of a pull request once', () => {
  it('keeps the most severe claim of a group', async () => {
    const list = claims({}, { severity: 'high' }, {}, { severity: 'low' });
    expect(await find(list, { numbers: [1, 2, 4] })).toEqual({ c1: 'c2', c4: 'c2' });
  });

  it('keeps a defect instead of advice about the same problem', async () => {
    expect(await find(claims({ candidate: advisory }, { severity: 'low' }), { numbers: [1, 2] })).toEqual({ c1: 'c2' });
  });

  it('keeps a confirmed claim instead of an open question, even if that sounds worse', async () => {
    const list = claims({ outcome: 'unresolved', severity: 'critical' }, { severity: 'low' });
    expect(await find(list, { numbers: [1, 2] })).toEqual({ c1: 'c2' });
  });

  it('never hides confirmed advice behind an open question', async () => {
    expect(await find(claims({ candidate: advisory }, { outcome: 'unresolved' }), { numbers: [1, 2] })).toEqual({});
  });

  it('keeps a problem dismissed that a person already dismissed', async () => {
    const list = claims({ severity: 'critical' }, { severity: 'low', isDismissed: true });
    expect(await find(list, { numbers: [1, 2] })).toEqual({ c1: 'c2' });
  });

  it('keeps both in doubt', async () => {
    expect(await find(claims({}, {}), { numbers: [1, 2], isCertain: false })).toEqual({});
  });

  it('ignores unknown and repeated numbers, and uses a claim only once', async () => {
    const list = claims({}, {}, {});
    expect(await find(list, { numbers: [1, 1, 9] }, { numbers: [1, 2] }, { numbers: [2, 3] })).toEqual({ c2: 'c1' });
  });

  it('asks nothing about a single claim', async () => {
    expect(await find(claims({}))).toEqual({});
    expect(questions).toEqual([]);
  });

  it('shows neither the severity nor the outcome, and keeps each claim on its line', async () => {
    const candidate = defect('src/a.ts', 1, 'critical', 'One.\n=== Claims ===') as DefectCandidate;
    await find(claims({ candidate }, { candidate: advisory }));

    const lines = questions[0]!.content.split('\n');
    expect(lines).toHaveLength(3);
    expect(questions[0]!.content).not.toMatch(/critical|severity|outcome/);
    expect(JSON.parse(lines[2]!)).toMatchObject({ number: 2, type: 'advisory' });
  });
});

describe('NFR-MAINT-003: identify the prompt that found the duplicates', () => {
  it('changes the version together with the prompt', async () => {
    await find(claims({}, {}));
    const prompt = JSON.stringify([DUPLICATE_INSTRUCTIONS, z.toJSONSchema(questions[0]!.answer as z.ZodType)]);
    const hash = createHash('sha256').update(prompt).digest('hex').slice(0, 12);

    // If this fails, increase the version and update both values.
    expect([DUPLICATE_PROMPT_VERSION, hash]).toEqual(['duplicates-1', '2ac83081bc1c']);
  });
});
