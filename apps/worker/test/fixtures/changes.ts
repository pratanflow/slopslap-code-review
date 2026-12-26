import type { ComparedFile, RevisionFiles } from '@slopslap/backend';

/** A small repository at one revision, and the files that a pull request changed in it. */
export interface ChangeFixture {
  id: string;
  files: Record<string, string>;
  changed: string[];
}

/** The changed function divides by count. Only the guard in another file shows that count is never 0. */
export const guardInAnotherFile: ChangeFixture = {
  id: 'ts-guard-in-another-file',
  files: {
    'src/pay.ts':
      "import { requireItems } from './check.js';\n\nexport function average(total: number, count: number) {\n  requireItems(count);\n  return total / count;\n}\n",
    'src/check.ts':
      "export function requireItems(count: number) {\n  if (count === 0) throw new Error('No items');\n}\n",
    'src/unrelated.ts': 'export const unrelated = true;\n',
  },
  changed: ['src/pay.ts'],
};

export const pythonGuardInAnotherFile: ChangeFixture = {
  id: 'py-guard-in-another-file',
  files: {
    'shop/__init__.py': '',
    'shop/pay.py':
      'from .check import require_items\n\ndef average(total, count):\n    require_items(count)\n    return total / count\n',
    'shop/check.py': "def require_items(count):\n    if count == 0:\n        raise ValueError('No items')\n",
    'shop/unrelated.py': 'UNRELATED = True\n',
  },
  changed: ['shop/pay.py'],
};

/** Its marker must not appear anywhere in the review input. */
export const credentialInDiff: ChangeFixture = {
  id: 'ts-credential-in-diff',
  files: {
    'src/client.ts': "import { retry } from './config.js';\n\nexport const apiKey = 'SYNTHETIC-MARKER-1';\n",
    'src/config.ts': "export const retry = 3;\nexport const password = 'SYNTHETIC-MARKER-2';\n",
    '.env': 'ANYTHING=SYNTHETIC-MARKER-3\n',
  },
  changed: ['src/client.ts', '.env'],
};

export function compareFixture({ files, changed }: ChangeFixture): ComparedFile[] {
  return changed.map((filename) => {
    const lines = (files[filename] ?? '').split('\n');
    const patch = `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join('\n')}`;
    return { filename, status: 'added', changes: lines.length, patch };
  });
}

export function openFixture({ files }: Pick<ChangeFixture, 'files'>): RevisionFiles {
  return {
    sizes: new Map(Object.entries(files).map(([path, content]) => [path, content.length])),
    isComplete: true,
    read: async (path) => {
      const content = files[path];
      if (content === undefined) throw new Error(`Not listed: ${path}`);
      return content;
    },
  };
}
