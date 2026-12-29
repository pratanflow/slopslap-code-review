import { describe, expect, it } from 'vitest';
import { code, plain } from '../src/reports/markdown.js';
import { type Report, renderSummary, SUMMARY_MARKER } from '../src/reports/summary.js';
import { advisory, defect, divisionLine } from './fixtures/findings.js';

const evidence = [{ ...divisionLine, observation: 'Nothing rejects 0.' }];
const empty: Report = {
  repositoryUrl: 'https://github.com/acme/repo-1',
  dashboardUrl: 'http://localhost:3001/repositories/r1/reviews/v1',
  headSha: 'abc123',
  coverage: { status: 'completed', filesTotal: 2, filesReviewed: 2, gaps: [] },
  defects: [],
  advisories: [],
  unresolved: [],
};

describe('FR-VERIFY-003: say what a recording shows', () => {
  const recorded = (isMet: boolean) => ({
    isReproduced: !isMet,
    checks: [{ label: 'Pays @octocat once', expected: '1', actual: isMet ? '1' : '2', isMet }],
  });
  const render = (recording: Report['defects'][number]['recording']) =>
    renderSummary({ ...empty, defects: [{ candidate: defect('high'), evidence, recording }] });

  it('names what was expected and observed', () => {
    expect(render(recorded(false))).toContain('Reproduced in a test: Pays @&#8203;octocat once. Expected 1, observed 2.');
  });

  it('says nothing without a recording, or if the defect did not happen', () => {
    for (const recording of [null, recorded(true)]) expect(render(recording)).not.toContain('Reproduced');
  });
});

describe('FR-REPORT-001: summary of a review', () => {
  it('counts four defects, two advisories, and one question, with the most severe defect first', () => {
    const summary = renderSummary({
      ...empty,
      defects: (['low', 'high', 'medium', 'critical'] as const).map((severity) => ({ candidate: defect(severity), evidence })),
      advisories: ['First advice.', 'Second advice.'].map((claim) => ({ candidate: advisory(claim), evidence })),
      unresolved: [{ candidate: defect('high', 'May fail.'), evidence, question: 'Who calls this?' }],
    });

    expect(summary.startsWith(SUMMARY_MARKER)).toBe(true);
    expect(summary).toContain('Reviewed commit: `abc123`');
    expect(summary).toContain('The review is complete. 2 of 2 reviewable files reviewed.');
    expect(summary).toContain(
      '**4 confirmed defects** (1 critical, 1 high, 1 medium, 1 low), 2 advisories, 1 question for human verification.',
    );
    const order = ['**Critical**', '**High**', '**Medium**', '**Low**', '### Needs Human', 'May fail.', '<details>', 'First advice.'];
    const positions = order.map((text) => summary.indexOf(text));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });

  it('links to the report, also if the review failed', () => {
    for (const status of ['completed', 'partial', 'failed'] as const) {
      expect(renderSummary({ ...empty, coverage: { ...empty.coverage, status } })).toContain(
        '[Open the full report](<http://localhost:3001/repositories/r1/reviews/v1>)',
      );
    }
  });

  it('separates what the code shows from what may follow', () => {
    expect(renderSummary({ ...empty, defects: [{ candidate: defect('high'), evidence }] })).toContain(
      [
        '- **High** [`src/pay.ts:5`](<https://github.com/acme/repo-1/blob/abc123/src/pay.ts#L5>): A high problem.',
        '  - When it happens: count is 0.',
        '  - Possible impact: The average is not a number.',
        '  - Evidence in the code:',
        '    - [`src/pay.ts:5`](<https://github.com/acme/repo-1/blob/abc123/src/pay.ts#L5>): Nothing rejects 0.',
      ].join('\n'),
    );
  });

  it('names what a partial review did not cover, and does not call the change free of defects', () => {
    const summary = renderSummary({
      ...empty,
      coverage: {
        status: 'partial',
        filesTotal: 3,
        filesReviewed: 1,
        gaps: [
          { reason: 'diff-too-large', path: 'src/big.ts' },
          { reason: 'review-failed', path: 'src/slow.ts', cause: 'temporary' },
          { reason: 'missing-dependency', path: 'src/pay.ts', specifier: './generated.js' },
        ],
      },
    });

    expect(summary).toContain('**The review is incomplete.** 1 of 3 reviewable files reviewed.');
    expect(summary).toContain('**0 confirmed defects**');
    expect(summary).toContain('The rest of the change may contain defects.');
    const [, notReviewed, lessContext] = summary.split(/### Not reviewed|<details>/);
    expect(notReviewed).toContain('`src/big.ts`');
    expect(notReviewed).toContain('`src/slow.ts`');
    expect(lessContext).toContain('An imported file was not found (`./generated.js`)');
  });

  it('says that a failed review checked nothing', () => {
    const gaps = [{ reason: 'review-failed' as const, path: 'src/pay.ts', cause: 'unroutable' as const }];
    const summary = renderSummary({ ...empty, coverage: { status: 'failed', filesTotal: 1, filesReviewed: 0, gaps } });

    expect(summary).toContain('**The review failed.** 0 of 1 reviewable file reviewed.');
    expect(summary).toContain('No AI provider met the privacy rules, so nothing was sent');
    expect(summary).toContain('this says nothing about the change');
  });

  it('stays within the limit of GitHub, keeps the counts, and says what is missing', () => {
    const long = 'word '.repeat(400);
    const gaps = Array.from({ length: 300 }, (_, i) => ({ reason: 'diff-too-large' as const, path: `src/${i}/${'x'.repeat(200)}` }));
    const summary = renderSummary({
      ...empty,
      coverage: { status: 'partial', filesTotal: 400, filesReviewed: 100, gaps },
      defects: Array.from({ length: 100 }, (_, i) => ({ candidate: defect(i === 99 ? 'critical' : 'low', long), evidence })),
      advisories: Array.from({ length: 50 }, () => ({ candidate: advisory(long), evidence })),
    });

    expect(summary.length).toBeLessThanOrEqual(60_000);
    expect(summary).toContain('**100 confirmed defects** (1 critical, 99 low), 50 advisories');
    expect(summary).toContain('**Critical**');
    expect(summary).toMatch(/\d+ more not shown, because the comment is too long\./);
    expect(summary.match(/<details>/g)?.length ?? 0).toBe(summary.match(/<\/details>/g)?.length ?? 0);
    expect(summary).toContain('The decision to merge is yours.');
  });
});

describe('hostile text from a model or a repository', () => {
  it.each([
    ['a mention', '@octocat', '@&#8203;octocat'],
    ['an issue reference', 'acme/other#1', 'acme/other\\#&#8203;1'],
    ['a short issue reference', 'GH-12', 'GH&#8203;-12'],
    ['an address', 'https://evil.test', 'https:&#8203;//evil.test'],
    ['an address without a scheme', 'www.evil.test', 'www&#8203;.evil.test'],
    ['an image', '![x](y)', '\\!\\[x\\]\\(y\\)'],
    ['HTML', '</details><!--', '\\</details\\>\\<\\!--'],
    ['an entity', '&lt;', '\\&lt;'],
    ['a new block', 'a\n\n# b\r\u2028c', 'a \\#&#8203; b c'],
    ['reversed text', 'a\u202Eb', 'ab'],
  ])('shows %s as text', (_, text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it('shortens a long text', () => {
    expect(plain('x'.repeat(5000))).toBe(`${'x'.repeat(1000)}…`);
  });

  it('keeps a file name from ending its code', () => {
    expect(code('a`@octocat`\n.ts')).toBe('a\\`@&#8203;octocat\\` .ts');
  });

  it('applies to every text of a finding', () => {
    const bad = '@octocat ![](https://evil.test) </details>';
    const hostile = {
      location: { path: 'a>`@octocat`) .ts', startLine: 1, endLine: 2 },
      claim: bad,
      consequence: bad,
      openQuestion: bad,
    };
    const cited = [{ ...hostile.location, observation: bad }];
    const summary = renderSummary({
      ...empty,
      headSha: 'abc123',
      coverage: { ...empty.coverage, gaps: [{ reason: 'missing-dependency', path: bad, specifier: '`@octocat`' }] },
      defects: [{ candidate: { ...defect('high'), ...hostile, trigger: bad }, evidence: cited }],
      advisories: [{ candidate: { ...advisory(''), ...hostile }, evidence: cited }],
      unresolved: [{ candidate: { ...defect('high'), ...hostile }, evidence: cited, question: null }],
    });

    const outsideCode = summary.replace(/`[^`\n]*`/g, '');
    expect(outsideCode).not.toMatch(/@octocat|https:\/\/evil|(?<!\\)!\[/);
    expect(summary.match(/(?<!\\)<\/details>/g)).toHaveLength(2 + (summary.match(/`[^`\n]*<\/details>[^`\n]*`/g)?.length ?? 0));
  });
});
