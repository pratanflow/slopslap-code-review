import type { Prisma } from '@slopslap/backend';
import { plain } from './markdown.js';

/** What the reports on GitHub need. The picture and the video stay in the dashboard, which checks who may see them. */
export const RECORDING_RESULT = { select: { isReproduced: true, checks: true } } satisfies Prisma.FindingRecordingDefaultArgs;
export type RecordingResult = Prisma.FindingRecordingGetPayload<typeof RECORDING_RESULT>;

/** Say what a recording shows. Null if there is none, or if the defect did not happen in it. */
export function describeRecording(recording: RecordingResult | null | undefined): string | null {
  const checks = (recording?.checks ?? []) as { label: string; expected: string; actual: string; isMet: boolean }[];
  const broken = checks.find(({ isMet }) => !isMet);
  if (!broken) return null;
  const { label, expected, actual } = broken;
  return `Reproduced in a test: ${plain(label)}. Expected ${plain(expected)}, observed ${plain(actual)}. The full report has a video.`;
}
