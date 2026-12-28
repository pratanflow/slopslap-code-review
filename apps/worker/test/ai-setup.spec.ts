import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  encryptApiKey,
  parsePrivateKey,
  PrismaService,
  readGitHubApp,
  readInstallation,
  type Review,
  saveGitHubApp,
  updateInstallation,
} from '@slopslap/backend';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addGitHubApp, loadBaseConfig } from '../src/config/config.js';
import type { ReviewInput } from '../src/context/review-input.js';
import { ClaudeCodeClient } from '../src/inference/claude-code-client.js';
import { InferenceClient } from '../src/inference/inference-client.js';
import { carryDismissals } from '../src/reviews/carry-dismissals.js';
import { reviewChange } from '../src/reviews/review-change.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';
import { ReviewRunner } from '../src/reviews/review-runner.js';
import { AiSetup } from '../src/setup/ai-setup.js';

vi.mock('../src/reviews/review-change.js');
vi.mock('../src/reviews/carry-dismissals.js');

const KEY = 'test-only-installation-key-long-enough';
const config = loadBaseConfig({ ...process.env, INSTALLATION_KEY: KEY });
const prisma = new PrismaService(config);
const setup = new AiSetup(config, prisma);

let bin: string;
beforeEach(async () => {
  await prisma.installation.deleteMany();
  await prisma.aiTool.deleteMany();
  await prisma.aiCheck.deleteMany();
  bin = mkdtempSync(join(tmpdir(), 'ai-setup-'));
  // Nothing else is on the path, so the real tools of this machine are not found.
  vi.stubEnv('PATH', bin);
  for (const name of ['ANTHROPIC_API_KEY', 'CODEX_API_KEY']) vi.stubEnv(name, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(() => prisma.$disconnect());

/** Put a stand-in for a tool on the path. */
function install(name: string, version: string, script: string): void {
  const path = join(bin, name);
  writeFileSync(path, `#!/bin/sh\nif [ "$1" = --version ]; then echo '${version}'; exit 0; fi\n${script}\n`);
  chmodSync(path, 0o755);
}
const result = (more: object) =>
  JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's', usage: {}, ...more });

describe('FR-SETUP-003: find the AI tools', () => {
  const scan = async () => {
    await updateInstallation(prisma, { scanRequestedAt: new Date() });
    await setup.step();
    return prisma.aiTool.findMany({ orderBy: { name: 'asc' } });
  };

  it('reports versions and whether somebody is signed in', async () => {
    install('claude', '2.1.0 (Claude Code)', 'exit 0');
    install('codex', 'codex-cli 0.180.0', 'exit 1');

    expect(await scan()).toEqual([
      { name: 'claudeCode', version: '2.1.0', isSignedIn: true },
      { name: 'codex', version: '0.180.0', isSignedIn: false },
    ]);
  });

  it('reports what is not installed, and notices a later installation', async () => {
    expect(await scan()).toMatchObject([{ version: null, isSignedIn: false }, { version: null }]);

    install('codex', 'codex-cli 0.180.0', 'exit 0');
    expect((await scan())[1]).toEqual({ name: 'codex', version: '0.180.0', isSignedIn: true });
  });

  it('counts an API key as a sign-in', async () => {
    install('codex', 'codex-cli 0.180.0', 'exit 1');
    vi.stubEnv('CODEX_API_KEY', 'key');
    expect((await scan())[1]).toMatchObject({ isSignedIn: true });
  });

  it('only scans when the dashboard asks', async () => {
    await scan();
    await prisma.aiTool.deleteMany();
    await setup.step();
    expect(await prisma.aiTool.count()).toBe(0);
  });
});

describe('FR-SETUP-003: test an AI before it is chosen', () => {
  const check = async (more = {}) => {
    await prisma.aiCheck.create({ data: { reviewAi: 'claudeCode', reviewModel: 'some-model', ...more } });
    await setup.step();
    return prisma.aiCheck.findFirstOrThrow();
  };

  it('passes if the model answers', async () => {
    install('claude', '2.1.0', `echo '${result({ structured_output: { isPrime: true } })}'`);
    expect(await check()).toMatchObject({ failure: null, finishedAt: expect.any(Date) });
  });

  it.each([
    ['unusable', result({ structured_output: { isPrime: 'yes' } })],
    ['unavailable', result({ is_error: true })],
    ['rejected', 'nothing'],
  ])('fails as %s', async (failure, printed) => {
    install('claude', '2.1.0', `echo '${printed}'`);
    expect(await check()).toMatchObject({ failure, finishedAt: expect.any(Date) });
  });

  it('uses the key that the operator entered', async () => {
    const ask = vi.spyOn(InferenceClient.prototype, 'ask').mockResolvedValue({ answer: { isPrime: true }, usage: {} as never });
    const openRouterApiKey = encryptApiKey(KEY, 'sk-or-entered');
    expect(await check({ reviewAi: 'openrouter', openRouterApiKey })).toMatchObject({ failure: null });
    expect(ask).toHaveBeenCalledOnce();
  });

  it('leaves a request to the worker that has it, unless that one stopped', async () => {
    install('claude', '2.1.0', `echo '${result({ structured_output: { isPrime: true } })}'`);
    expect(await check({ startedAt: new Date() })).toMatchObject({ finishedAt: null });
    await prisma.aiCheck.updateMany({ data: { startedAt: new Date(Date.now() - 4 * 60_000) } });
    await setup.step();
    expect(await prisma.aiCheck.findFirst()).toMatchObject({ finishedAt: expect.any(Date) });
  });
});

describe('what the operator saved', () => {
  const pem = parsePrivateKey(
    readFileSync(process.env.GITHUB_APP_PRIVATE_KEY_PATH!, 'utf8'),
  ).export({ type: 'pkcs8', format: 'pem' }) as string;
  const app = {
    appId: '7',
    slug: 'slopslap-7',
    clientId: 'client',
    clientSecret: 'CLIENT-SECRET',
    privateKey: pem,
    webhookSecret: null,
  };

  it('NFR-SEC-005: keeps secrets encrypted, and needs the right key to read them', async () => {
    await saveGitHubApp(prisma, KEY, app);

    const saved = await readInstallation(prisma);
    expect(JSON.stringify(saved)).not.toMatch(/CLIENT-SECRET|PRIVATE KEY/);
    expect(readGitHubApp(saved, KEY)).toEqual(app);
    expect(() => readGitHubApp(saved, 'another-key-that-is-long-enough-too')).toThrow('INSTALLATION_KEY is not');
    // One secret cannot take the place of another.
    const swapped = { ...saved!, githubClientSecret: saved!.githubPrivateKey };
    expect(() => readGitHubApp(swapped, KEY)).toThrow('INSTALLATION_KEY is not');
  });

  it('uses a changed AI for the next review, without a restart', async () => {
    vi.spyOn(ReviewCheckpoints.prototype, 'measure').mockResolvedValue({} as never);
    vi.mocked(reviewChange).mockResolvedValue([]);
    vi.mocked(carryDismissals).mockResolvedValue([]);
    const runner = new ReviewRunner(addGitHubApp(config, app), prisma);
    const run = () => runner.run({ id: 'r', attempts: 1 } as Review, {} as ReviewInput, new AbortController().signal);
    await expect(run()).rejects.toThrow('No AI is chosen yet.');

    await updateInstallation(prisma, {
      reviewAi: 'openrouter',
      reviewModel: 'lab/one',
      openRouterApiKey: encryptApiKey(KEY, 'sk-or-1'),
    });
    await run();
    expect(vi.mocked(reviewChange).mock.lastCall!.slice(1, 3)).toEqual(['lab/one', expect.any(InferenceClient)]);

    await updateInstallation(prisma, { reviewAi: 'claudeCode', reviewModel: 'two', openRouterApiKey: null });
    await run();
    expect(vi.mocked(reviewChange).mock.lastCall!.slice(1, 3)).toEqual(['two', expect.any(ClaudeCodeClient)]);
  });
});
