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

it('names what is missing', async () => {
  await expect(bundle({ browser: true, script, stubs: [] }, repository)).rejects.toThrow(
    'src/components/checkout.tsx:2: Could not resolve "@vendor/analytics"',
  );
  await expect(bundle({ browser: true, script: 'const a = ;', stubs }, repository)).rejects.toThrow('Unexpected');
});
