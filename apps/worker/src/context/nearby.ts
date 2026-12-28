import { posix } from 'node:path';

/**
 * Sort files by how likely they say something about the changed ones, judged by their paths alone, because reading
 * them costs a request each. Tests and other files with the same name come first, then the rest of the change, and
 * then the files in the closest folders.
 */
export function sortByCloseness(paths: string[], own: string[], changed: Set<string>): string[] {
  const names = new Set(own.map(nameOf));
  const folders = [...new Set(own.map(posix.dirname))].map(split);
  const distances = new Map<string, number>();
  const distanceOf = (folder: string) => {
    let distance = distances.get(folder);
    if (distance === undefined) {
      const parts = split(folder);
      distance = Math.min(...folders.map((other) => countSteps(parts, other)));
      distances.set(folder, distance);
    }
    return distance;
  };
  const ranked = paths.map((path) => ({
    path,
    group: names.has(nameOf(path)) ? 0 : changed.has(path) ? 1 : 2,
    distance: distanceOf(posix.dirname(path)),
  }));
  ranked.sort((a, b) => a.group - b.group || a.distance - b.distance || (a.path < b.path ? -1 : 1));
  return ranked.map(({ path }) => path);
}

/** "src/pay.test.ts" and "tests/test_pay.py" are both about "pay". */
function nameOf(path: string): string {
  return posix
    .basename(path)
    .replace(/\..*$/, '')
    .replace(/^test_|_test$/, '');
}

const split = (folder: string) => (folder === '.' ? [] : folder.split('/'));

/** How many folders to go up and down from one to the other. */
function countSteps(a: string[], b: string[]): number {
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++;
  return a.length + b.length - 2 * shared;
}
