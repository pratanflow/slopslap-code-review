import { posix } from 'node:path';
import { z } from 'zod';
import { parents } from './imports.js';

const versions = z.record(z.string(), z.string()).optional();
const manifest = z.object({
  dependencies: versions,
  devDependencies: versions,
  optionalDependencies: versions,
});
const lockFile = z.object({ packages: z.record(z.string(), z.unknown()) });

/** Find the lock file of npm that covers a package.json, and the name of the package in it. */
export function locateLockFile(path: string, exists: (path: string) => boolean): { lock: string; key: string } | undefined {
  const folder = posix.dirname(path);
  const root = parents(folder).find((parent) => exists(posix.join(parent, 'package-lock.json')));
  return root === undefined ? undefined : { lock: posix.join(root, 'package-lock.json'), key: posix.relative(root, folder) };
}

/**
 * Compare a package.json with what npm copied from it into the lock file. A model never sees the lock file, and could
 * not compare two such long lists reliably. Return one sentence for each difference.
 */
export function compareWithLock(source: string, lock: string, key: string): { line: number; message: string }[] {
  const packages = lockFile.safeParse(parseJson(lock)).data?.packages ?? {};
  const declared = manifest.safeParse(parseJson(source));
  const locked = manifest.safeParse(packages[key]);
  if (!declared.success || !locked.success) return [];
  const lines = source.split('\n');
  const lineOf = (name: string) => lines.findIndex((line) => line.trimStart().startsWith(`${JSON.stringify(name)}:`)) + 1 || 1;
  const isInstalled = (name: string) => [key, ''].some((folder) => posix.join(folder, 'node_modules', name) in packages);
  // An optional dependency can also stand among the others.
  const merge = ({ dependencies, devDependencies, optionalDependencies }: z.infer<typeof manifest>) =>
    new Map(Object.entries({ ...devDependencies, ...dependencies, ...optionalDependencies }));
  const [wanted, known] = [merge(declared.data), merge(locked.data)];
  const describe = (name: string): string | undefined => {
    const [version, old] = [wanted.get(name), known.get(name)];
    if (version === old) return undefined;
    if (version === undefined) return `package-lock.json still lists ${name}, but package.json does not. "npm ci" does not install it for this package.`;
    if (!isInstalled(name)) return `package.json needs ${name} ${version}, but package-lock.json does not have it, so "npm ci" fails.`;
    return `package.json needs ${name} ${version}, but package-lock.json was made ${old ? `for ${old}` : 'without it'}. "npm ci" fails if the locked version does not fit.`;
  };
  return [...new Set([...wanted.keys(), ...known.keys()])].flatMap((name) => {
    const message = describe(name);
    return message ? [{ line: lineOf(name), message }] : [];
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
