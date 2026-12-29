import { createHash } from 'node:crypto';
import type { InlineComment, LineSpan } from '@slopslap/backend';
import { readPatch } from '../context/patch.js';
import type { ChangedFile } from '../context/change.js';
import type { DefectCandidate } from '../pipeline/candidate-prompt.js';
import type { Evidence } from '../pipeline/line-range.js';
import { linksTo } from './code-links.js';
import { describeRecording, type RecordingResult } from './describe-recording.js';
import { plain } from './markdown.js';

/** The first line of every inline comment. It is invisible on GitHub and describes the defect to later reviews. */
const MARKER = /^<!-- slopslap:inline ([a-z-]+) ([0-9a-f]{16}) -->/;
const MAX_EVIDENCE = 5;

/** The lines of each changed file that GitHub shows in the diff, with their text. */
export type DiffLines = Map<string, Map<number, string>>;

/** A defect and the part of its location that the diff shows. */
export interface PlacedDefect {
  candidate: DefectCandidate;
  evidence: Evidence[];
  lines: LineSpan;
  /** Identifies the text of these lines, wherever they are. */
  codeHash: string;
}

export function readDiffLines(files: ChangedFile[]): DiffLines {
  return new Map(
    files.map(({ path, patch }) => [
      path,
      new Map([...readPatch(patch)].flatMap(({ number, text }) => (number === undefined ? [] : [[number, text]]))),
    ]),
  );
}

/** Find where a comment on a defect can go. Return null if the diff shows none of its lines. */
export function place(candidate: DefectCandidate, evidence: Evidence[], diff: DiffLines): PlacedDefect | null {
  const { path, startLine, endLine } = candidate.location;
  const shown = diff.get(path);
  const start = [...(shown?.keys() ?? [])].find((line) => line >= startLine && line <= endLine);
  if (!shown || start === undefined) return null;
  // GitHub accepts only lines that follow each other in the diff.
  let end = start;
  while (end < endLine && shown.has(end + 1)) end++;

  const text = [...shown].filter(([line]) => line >= start && line <= end).map(([, code]) => code.trim());
  const codeHash = createHash('sha256').update(text.join('\n')).digest('hex').slice(0, 16);
  return { candidate, evidence, lines: { start, end }, codeHash };
}

/**
 * Find the comment that already discusses each defect. A model describes the same defect differently each time, so
 * the place decides, and the category only helps to choose. Each comment stands for one defect, so that a second
 * defect in the same lines still gets its own.
 */
export function matchComments<T extends PlacedDefect>(defects: T[], comments: InlineComment[]): Map<T, InlineComment> {
  const matches = new Map<T, InlineComment>();
  const free = new Set(comments.filter(({ body }) => MARKER.test(body)));
  for (const needsCategory of [true, false]) {
    for (const defect of defects) {
      if (matches.has(defect)) continue;
      const match = [...free].find((comment) => {
        const [, category, codeHash] = MARKER.exec(comment.body)!;
        if (comment.path !== defect.candidate.location.path) return false;
        const isSameCategory = category === defect.candidate.category;
        if (needsCategory && !isSameCategory) return false;
        if (comment.lines) return comment.lines.start <= defect.lines.end && comment.lines.end >= defect.lines.start;
        // GitHub lost track of the lines, for example after a rebase.
        return isSameCategory && codeHash === defect.codeHash;
      });
      if (!match) continue;
      matches.set(defect, match);
      free.delete(match);
    }
  }
  return matches;
}

/** Write the comment on the lines of a defect (FR-REPORT-002). */
export function renderInlineComment(
  { candidate, evidence, codeHash, recording }: PlacedDefect & { recording?: RecordingResult | null },
  repositoryUrl: string,
  headSha: string,
): string {
  const link = linksTo(repositoryUrl, headSha);
  const hidden = evidence.length - MAX_EVIDENCE;
  const reproduction = describeRecording(recording);
  return [
    `<!-- slopslap:inline ${candidate.category} ${codeHash} -->`,
    `**${candidate.severity === 'critical' ? 'Critical' : 'High'} defect:** ${plain(candidate.claim)}`,
    '',
    `- When it happens: ${plain(candidate.trigger)}`,
    `- Possible impact: ${plain(candidate.consequence)}`,
    ...(reproduction ? [`- ${reproduction}`] : []),
    '- Evidence in the code:',
    ...evidence.slice(0, MAX_EVIDENCE).map((item) => `  - ${link(item)}: ${plain(item.observation)}`),
    ...(hidden > 0 ? [`  - ${hidden} more not shown here.`] : []),
    '',
    'Written by Slopslap with AI, which can be wrong.',
  ].join('\n');
}
