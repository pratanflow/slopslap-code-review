import { posix } from 'node:path';

const LOCK_FILES = new Set([
  ...['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'deno.lock'],
  ...['poetry.lock', 'uv.lock', 'pdm.lock', 'pixi.lock', 'Pipfile.lock'],
  ...['Cargo.lock', 'Gemfile.lock', 'Podfile.lock', 'composer.lock', 'flake.lock', 'go.sum', 'mix.lock', 'pubspec.lock'],
]);
const GENERATED = /\.min\.(?:[cm]?js|css)$|\.(?:[cm]?js|css)\.map$|\.generated\.\w+$|\.pb\.\w+$|_pb2(?:_grpc)?\.pyi?$|(?:^|\/)__generated__\//;

/**
 * Whether a tool writes the file, so that nobody corrects it by hand. Only the name counts. Otherwise a comment in the
 * reviewed code could turn the review off (NFR-SEC-007).
 */
export function isGenerated(path: string): boolean {
  return LOCK_FILES.has(posix.basename(path)) || GENERATED.test(path);
}
