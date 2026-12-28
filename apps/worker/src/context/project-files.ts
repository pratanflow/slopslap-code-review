import { posix } from 'node:path';
import { parents } from './imports.js';

/** Rules that the project wrote down for its contributors, and the packages that it declares. */
const NAMES = ['AGENTS.md', 'CLAUDE.md', 'package.json', 'pyproject.toml', 'setup.py', 'requirements.txt'];

/** Name the project files that can apply to a file, the closest first: those in its folder and in every folder above. */
export function findProjectFiles(path: string, exists: (path: string) => boolean): string[] {
  return parents(posix.dirname(path))
    .flatMap((folder) => NAMES.map((name) => posix.join(folder, name)))
    .filter((file) => file !== path && exists(file));
}
