import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScenarioError } from './bundle.js';
import { record } from './record.js';

// Record one scenario: main.js <folder>
//   <folder>/scenario.json  What to run
//   <folder>/repo           The code under review: some files, or a whole repository
// Prints one JSON object: the recording, or why the script does not work.
// The program that started the container can be gone, so end in any case.
setTimeout(() => process.exit(1), 50_000).unref();

const folder = process.argv[2] ?? '/job';
let result: object;
try {
  result = await record(JSON.parse(await readFile(join(folder, 'scenario.json'), 'utf8')), join(folder, 'repo'));
} catch (error) {
  if (!(error instanceof ScenarioError)) throw error;
  result = { error: error.message.slice(0, 2000) };
}
// Wait until everything is written, because a pipe can be slower than this program.
process.stdout.write(JSON.stringify(result), () => process.exit(0));
