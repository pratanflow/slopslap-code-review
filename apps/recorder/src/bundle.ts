import { access } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type BuildFailure, type BuildResult, type Plugin } from 'esbuild';

const TOOLKIT = fileURLToPath(new URL('../toolkit/recorder.ts', import.meta.url));
const STAND_INS = fileURLToPath(new URL('../toolkit/stand-ins/', import.meta.url));
const PACKAGES = fileURLToPath(new URL('../node_modules', import.meta.url));
const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];
/** Styles and pictures of the repository are not needed to show how it behaves. */
const ASSETS = /\.(?:css|s[ac]ss|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?)$/;

export interface Scenario {
  /** Whether it needs a page. Otherwise it runs in Node.js. */
  browser: boolean;
  /** TypeScript, with JSX. It imports the code under review as "/repo/<path>". */
  script: string;
  /** Stand-ins for packages and files that the recording does not have, by the name in the import. */
  stubs: { specifier: string; code: string }[];
}

/** The script cannot run as it is. The message can be shown to whoever wrote it. */
export class ScenarioError extends Error {}

/** Bundle the script with the code under review. Returns the code, and the files of the repository that are in it. */
export async function bundle({ browser, script, stubs }: Scenario, repository: string) {
  const known = new Map(stubs.map(({ specifier, code }) => [specifier, code]));
  const isInRepository = (path: string) => !relative(repository, path).startsWith('..');

  const resolver: Plugin = {
    name: 'recorder',
    setup(setup) {
      setup.onResolve({ filter: /.*/ }, async ({ path, importer, namespace, kind }) => {
        if (kind === 'entry-point') return;
        if (path === 'recorder') return { path: TOOLKIT };
        if (path === 'scenario') return { path, namespace: 'scenario' };
        // Only for the repository. The packages of the recorder itself must stay as they are.
        const isRepositoryCode = namespace !== 'file' || isInRepository(importer);
        if (!isRepositoryCode) return;
        if (known.has(path)) return { path, namespace: 'stub' };
        if (ASSETS.test(path)) return { path, namespace: 'asset' };
        const alias = path.startsWith('/repo/') ? null : /^[@~]\/(.*)/.exec(path)?.[1];
        if (path.startsWith('/repo/')) return locate([join(repository, path.slice('/repo/'.length))]);
        // By convention, "@/" and "~/" stand for the source folder of the nearest project.
        if (alias) return locate(parentsOf(dirname(importer), repository).flatMap((folder) => [join(folder, 'src', alias), join(folder, alias)]));
        return findStandIn(path);
      });
      setup.onLoad({ filter: /.*/, namespace: 'scenario' }, () => ({ contents: repair(script), loader: 'tsx', resolveDir: PACKAGES }));
      setup.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: known.get(path)!, loader: 'tsx', resolveDir: PACKAGES }));
      setup.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({ contents: 'export default ""', loader: 'js' }));
    },
  };

  try {
    const { outputFiles, metafile } = (await build({
      stdin: { contents: ENTRY, loader: 'ts', resolveDir: PACKAGES },
      bundle: true,
      write: false,
      metafile: true,
      logLevel: 'silent',
      format: 'esm',
      target: 'esnext',
      jsx: 'automatic',
      keepNames: true,
      absWorkingDir: repository,
      nodePaths: [PACKAGES],
      platform: browser ? 'browser' : 'node',
      define: browser ? { 'process.env.NODE_ENV': '"development"' } : {},
      banner: {
        js: browser
          ? 'globalThis.process ??= { env: {} };'
          : "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire('/');",
      },
      plugins: [resolver],
    })) as BuildResult<{ write: false; metafile: true }>;
    const [output] = Object.values(metafile.outputs);
    const used = Object.entries(output!.inputs).filter(([path, { bytesInOutput }]) => bytesInOutput > 0 && !/^\.\.|[:<]/.test(path));
    return { code: outputFiles[0]!.text, used: used.map(([path]) => path) };
  } catch (error) {
    const { errors } = error as BuildFailure;
    if (!errors) throw error;
    const lines = errors.map(({ text, location }) => `${location ? `${location.file}:${location.line}: ` : ''}${text}`);
    throw new ScenarioError(lines.join('\n'));
  }
}

const FUNCTIONS = ['calls', 'check', 'click', 'crashes', 'note', 'race', 'render', 'run', 'server', 'settle', 'type', 'wait'];

/**
 * Models sometimes forget an import from the toolkit, or to wait for a step. This is cheaper than asking them again.
 * It only changes the script, because the same mistake in the code of the repository is a defect that must show.
 */
function repair(script: string): string {
  const imported = [...script.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]recorder['"]/g)].map((match) => match[1]).join();
  const forgotten = FUNCTIONS.filter((name) => {
    const isKnown = new RegExp(`\\b${name}\\b`).test(imported) || new RegExp(`\\b(?:const|let|var|function)\\s+${name}\\b`).test(script);
    return !isKnown && new RegExp(`(?<![.\\w])${name}\\(`).test(script);
  });
  const missing = forgotten.length > 0 ? `import { ${forgotten.join(', ')} } from 'recorder'; ` : '';
  // Only at the start of a line, where the code is not inside a function.
  return missing + script.replace(/^(?=(?:check|click|race|render|run|type|wait)\()/gm, 'await ');
}

/** Loads the script late, so that its errors can be reported, too. */
const ENTRY = `
import { describe, noteCrash } from 'recorder';
const host = globalThis.__recorder;
if (typeof window === 'undefined') {
  process.on('uncaughtException', noteCrash);
  process.on('unhandledRejection', noteCrash);
} else {
  addEventListener('error', ({ error, message }) => noteCrash(error ?? message));
  addEventListener('unhandledrejection', ({ reason }) => noteCrash(reason));
}
try {
  await import('scenario');
  await host('finish', {});
} catch (error) {
  await host('fail', { message: describe(error) });
}
`;

/** Common packages come with the recorder, so that nobody has to write them again. The names of the files are fixed. */
async function findStandIn(name: string) {
  if (!/^[a-z][a-z/-]*$/.test(name)) return undefined;
  return locate([join(STAND_INS, name.replaceAll('/', '__'))]);
}

async function locate(paths: string[]) {
  for (const path of paths.flatMap((one) => EXTENSIONS.map((extension) => one + extension))) {
    // A folder is no file, but the names with "index" find what it exports.
    if (/\.[a-z]+$/.test(path) && (await access(path).then(() => true, () => false))) return { path };
  }
  return undefined;
}

function parentsOf(folder: string, root: string): string[] {
  return folder === root || relative(root, folder).startsWith('..') ? [root] : [folder, ...parentsOf(dirname(folder), root)];
}
