/**
 * Runs in its own thread, so that a slow or broken linter can be stopped. It reads text and never runs it, and knows
 * nothing about the files or settings of the reviewed project. Node.js also starts it as TypeScript, in tests.
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { Problem, SourceFile } from './lint.js';

/** Only rules about code that fails or does nothing. A model needs no help with unused names or the order of imports. */
const PYTHON_RULES = [
  // Formats and comparisons that fail, unreachable or misplaced statements, and names that do not exist.
  ...['F50', 'F52', 'F6', 'F7', 'F82'],
  // Mutable defaults, functions in loops that see the last value, reused generators, changes to a list while reading it.
  ...['B006', 'B012', 'B015', 'B018', 'B020', 'B023', 'B025', 'B029', 'B030', 'B031', 'B032', 'B035', 'B039', 'B909'],
  ...['PLE', 'ASYNC210', 'ASYNC220', 'ASYNC221', 'ASYNC222', 'ASYNC251', 'RUF006', 'S501', 'S506'],
];
const JAVASCRIPT_RULES = {
  correctness: [
    'noConstAssign',
    'noConstantCondition',
    'noInvalidUseBeforeDeclaration',
    'noSelfAssign',
    'noUnreachable',
    'noUnsafeFinally',
    'noUnsafeOptionalChaining',
    'useExhaustiveDependencies',
    'useHookAtTopLevel',
    'useIsNan',
  ],
  suspicious: [
    'noAsyncPromiseExecutor',
    'noCompareNegZero',
    'noDuplicateCase',
    'noDuplicateClassMembers',
    'noDuplicateElseIf',
    'noDuplicateObjectKeys',
    'noFallthroughSwitchClause',
    'noSelfCompare',
    'noSparseArray',
    'noUnsafeNegation',
    'useGetterReturn',
    'useIterableCallbackReturn',
  ],
};

async function lintPython(files: SourceFile[]): Promise<Problem[]> {
  const { PositionEncoding, Workspace } = await import('@astral-sh/ruff-wasm-nodejs');
  const ruff = new Workspace({ lint: { select: PYTHON_RULES } }, PositionEncoding.Utf32);
  return files.flatMap(({ path, text }) => {
    const found = ruff.check(text) as { code: string | null; message: string; start_location: { row: number } }[];
    return found.flatMap(({ code, message, start_location: { row } }) => {
      // The file can use a syntax that this version does not know yet.
      if (!code || code === 'invalid-syntax') return [];
      return [{ path, line: row, rule: code, message }];
    });
  });
}

async function lintJavaScript(files: SourceFile[]): Promise<Problem[]> {
  const { Biome, spanInBytesToSpanInCodeUnits } = await import('@biomejs/js-api/nodejs');
  const biome = new Biome();
  const { projectKey } = biome.openProject('/project');
  const turnOn = (rules: string[]) => ({ recommended: false, ...Object.fromEntries(rules.map((rule) => [rule, 'warn'])) });
  biome.applyConfiguration(projectKey, {
    assist: { enabled: false },
    linter: {
      rules: {
        recommended: false,
        correctness: turnOn(JAVASCRIPT_RULES.correctness),
        suspicious: turnOn(JAVASCRIPT_RULES.suspicious),
      },
    },
  });
  return files.flatMap(({ path, text }) => {
    const { diagnostics } = biome.lintContent(projectKey, text, { filePath: `/project/${path}` });
    return diagnostics.flatMap(({ category, description, location: { span } }) => {
      if (!category?.startsWith('lint/') || !span) return [];
      const [start] = spanInBytesToSpanInCodeUnits(span, text);
      return [{ path, line: text.slice(0, start).split('\n').length, rule: category.split('/').at(-1)!, message: description }];
    });
  });
}

const files = workerData as SourceFile[];
const python = files.filter(({ path }) => path.endsWith('.py'));
const javaScript = files.filter(({ path }) => !path.endsWith('.py'));
// One linter that fails says nothing about the other.
const results = await Promise.allSettled([
  python.length > 0 ? lintPython(python) : [],
  javaScript.length > 0 ? lintJavaScript(javaScript) : [],
]);
parentPort!.postMessage(results.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])));
