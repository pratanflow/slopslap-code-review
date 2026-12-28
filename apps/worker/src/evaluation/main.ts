import { createInterface } from 'node:readline/promises';
import { describeProblem, main } from './cli.js';

const stop = new AbortController();
const isAsking = ['decide', 'label'].includes(process.argv[2] ?? '');
// The first Ctrl+C keeps what is finished and marks the run as incomplete. Answers of a person are already saved.
if (!isAsking) process.once('SIGINT', () => stop.abort());

/** Ask one question. Lines that arrive early are kept, so that answers can also come from a file. */
function createPrompt() {
  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  return async (question: string) => {
    process.stdout.write(question);
    const { value, done } = await lines.next();
    return done ? null : value;
  };
}

try {
  const prompt = isAsking ? createPrompt() : undefined;
  process.exitCode = await main(process.argv.slice(2), process.env, stop.signal, { prompt });
} catch (error) {
  console.error(describeProblem(error) ?? error);
  process.exitCode = 1;
} finally {
  // The open input would keep the process alive.
  if (isAsking) process.stdin.destroy();
}
