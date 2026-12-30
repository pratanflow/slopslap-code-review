import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { bundle } from '../src/bundle.js';

const repository = fileURLToPath(new URL('repository', import.meta.url));
const stubs = [{ specifier: '@vendor/analytics', code: 'export const track = () => {};' }];
const script = "import { Checkout } from '/repo/src/components/checkout'; import { render } from 'recorder'; await render(<Checkout total={1} />);";

it('names the files of the repository that run', async () => {
  const { used } = await bundle({ browser: true, script, stubs }, repository);
  expect(used.sort()).toEqual(['src/components/checkout.tsx', 'src/price.ts']);
});

it('does not count a file that is only named, or replaced', async () => {
  const unused = "import { formatPrice } from '/repo/src/price'; export {};";
  expect((await bundle({ browser: true, script: unused, stubs }, repository)).used).toEqual([]);

  const replaced = [...stubs, { specifier: '@/price', code: 'export const formatPrice = String;' }];
  expect((await bundle({ browser: true, script, stubs: replaced }, repository)).used).toEqual(['src/components/checkout.tsx']);
});

it('repairs a script without an import or an await', async () => {
  const forgetful = "import { formatPrice } from '/repo/src/price';\ncheck('Price', '$1.00', () => formatPrice(1));\nconst list = [1].map(() => {\n  wait(1);\n});";
  const { code, used } = await bundle({ browser: false, script: forgetful, stubs: [] }, repository);
  expect(code).toMatch(/await check\("Price"/);
  expect(code).toMatch(/^\s+wait\(1\)/m);
  expect(used).toEqual(['src/price.ts']);

  // The same mistake in the code of the repository must stay visible.
  const broken = join(await mkdtemp(join(tmpdir(), 'broken-')), 'src');
  await mkdir(broken);
  await writeFile(join(broken, 'a.ts'), 'export const a = () => wait(1);');
  const result = await bundle({ browser: false, script: "import { a } from '/repo/src/a';\na();", stubs: [] }, join(broken, '..'));
  expect(result.code).toMatch(/\(\) => wait\(1\)/);
});

it('names what is missing', async () => {
  await expect(bundle({ browser: true, script, stubs: [] }, repository)).rejects.toThrow(
    'src/components/checkout.tsx:2: Could not resolve "@vendor/analytics"',
  );
  await expect(bundle({ browser: true, script: 'const a = ;', stubs }, repository)).rejects.toThrow('Unexpected');
});
