import { posix } from 'node:path';

/** Text that names another file, as written in the source. */
export interface Import {
  specifier: string;
  /** Repository paths to try, in order. The first one that exists is the imported file. */
  candidates: string[];
  /** The specifier can only mean a file of this repository, so it is a gap if no candidate exists. */
  isLocal: boolean;
}

const JAVASCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const PYTHON = /\.pyi?$/;
/** Languages whose imports are not followed yet. */
const OTHER_CODE = /\.(?:c|cc|cpp|cs|dart|ex|exs|go|h|hpp|java|kt|kts|lua|php|rb|rs|scala|svelte|swift|vue)$/;

const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];
/** TypeScript code names the compiled file, so "./check.js" usually means "./check.ts". */
const COMPILED: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

// Comments and other strings are matched too, and skipped, so text inside them is not taken for an import.
// Their closing mark is optional: otherwise a crafted file with many opening marks would take minutes to scan.
const JAVASCRIPT_IMPORTS =
  /\b(?:from|import)\s*(["'])([^"'\n]+)\1|\b(?:import|require)\s*\(\s*(["'])([^"'\n]+)\3|\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\[\s\S]|[^`\\])*`?/g;
const PYTHON_IMPORTS =
  /^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*\)?|[^\n#]+)|^[ \t]*import[ \t]+([^\n#]+)|"""[\s\S]*?(?:"""|(?![\s\S]))|'''[\s\S]*?(?:'''|(?![\s\S]))/gm;

export function isCode(path: string): boolean {
  return JAVASCRIPT.test(path) || PYTHON.test(path);
}

export function isUnsupportedCode(path: string): boolean {
  return OTHER_CODE.test(path);
}

/** Find the files that a source file imports. The code is only read as text, never run (NFR-SEC-007). */
export function findImports(path: string, source: string): Import[] {
  if (JAVASCRIPT.test(path)) return findJavaScriptImports(path, source);
  if (PYTHON.test(path)) return findPythonImports(path, source);
  return [];
}

/** Name the packages that a JavaScript or TypeScript file imports. */
export function findPackages(source: string): string[] {
  const specifiers = [...source.matchAll(JAVASCRIPT_IMPORTS)].flatMap((match) => match[2] ?? match[4] ?? []);
  return [...new Set(specifiers)].filter((specifier) => !/^(?:\.|[@~]?\/|node:)/.test(specifier));
}

function findJavaScriptImports(path: string, source: string): Import[] {
  const imports: Import[] = [];
  for (const match of source.matchAll(JAVASCRIPT_IMPORTS)) {
    const specifier = match[2] ?? match[4];
    if (!specifier) continue;
    const folder = posix.dirname(path);
    if (/^\.\.?(?:\/|$)/.test(specifier)) {
      imports.push({ specifier, candidates: withExtensions(posix.join(folder, specifier)), isLocal: true });
    } else if (/^[@~]\//.test(specifier)) {
      // By convention, "@/" and "~/" stand for the source folder of the nearest project.
      const roots = parents(folder).flatMap((parent) => [posix.join(parent, 'src'), parent]);
      const candidates = roots.flatMap((root) => withExtensions(posix.join(root, specifier.slice(2))));
      imports.push({ specifier, candidates, isLocal: true });
    }
    // Anything else is a package.
  }
  return imports;
}

function withExtensions(path: string): string[] {
  const extension = posix.extname(path);
  const stem = path.slice(0, path.length - extension.length);
  return [
    path,
    ...(COMPILED[extension] ?? []).map((source) => stem + source),
    ...EXTENSIONS.map((added) => path + added),
    ...EXTENSIONS.map((added) => posix.join(path, `index${added}`)),
  ];
}

function findPythonImports(path: string, source: string): Import[] {
  const imports: Import[] = [];
  for (const [, from, names, modules] of source.matchAll(PYTHON_IMPORTS)) {
    if (from !== undefined && names !== undefined) {
      const { roots, module, isLocal } = locatePythonModule(path, from);
      // "from shop import tax" can name the file shop/tax.py or something defined in shop itself.
      for (const name of splitNames(names)) {
        const candidates = roots.flatMap((root) => [
          ...pythonFiles(posix.join(root, module, name)),
          ...pythonFiles(posix.join(root, module)),
        ]);
        imports.push({ specifier: from, candidates, isLocal });
      }
    }
    for (const name of splitNames(modules ?? '')) {
      const { roots, module, isLocal } = locatePythonModule(path, name);
      const candidates = roots.flatMap((root) => pythonFiles(posix.join(root, module)));
      imports.push({ specifier: name, candidates, isLocal });
    }
  }
  return imports;
}

function locatePythonModule(path: string, name: string) {
  const dots = /^\.*/.exec(name)![0].length;
  const module = name.slice(dots).replaceAll('.', '/');
  const folder = posix.dirname(path);
  // One dot means the current package, and each further dot its parent.
  if (dots > 0) return { roots: [posix.join(folder, '../'.repeat(dots - 1))], module, isLocal: true };
  const roots = parents(folder).flatMap((parent) => [parent, posix.join(parent, 'src')]);
  // It could be an installed package instead, so not finding it proves nothing.
  return { roots, module, isLocal: false };
}

function splitNames(names: string): string[] {
  return names
    .replace(/#.*/g, '')
    .replace(/[()\\]/g, '')
    .split(',')
    // Drop the alias in "tax as rate".
    .map((name) => name.trim().split(/\s/)[0]!)
    .filter((name) => /^[\w.]+$/.test(name));
}

function pythonFiles(path: string): string[] {
  return [`${path}.py`, posix.join(path, '__init__.py'), `${path}.pyi`];
}

/** "a/b" gives "a/b", "a", and the root ".". */
export function parents(folder: string): string[] {
  return folder === '.' ? ['.'] : [folder, ...parents(posix.dirname(folder))];
}
