import { describeProblem, main } from './cli.js';

const stop = new AbortController();
// The first Ctrl+C keeps what is finished and marks the run as incomplete.
process.once('SIGINT', () => stop.abort());
try {
  process.exitCode = await main(process.argv.slice(2), process.env, stop.signal);
} catch (error) {
  console.error(describeProblem(error) ?? error);
  process.exitCode = 1;
}
