import { chmodSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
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
import { joinDuplicates, reviewChange } from '../src/reviews/review-change.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';
import { ReviewRunner } from '../src/reviews/review-runner.js';
import { AiSetup } from '../src/setup/ai-setup.js';
import { isSignInPage } from '../src/setup/connect-ai-tool.js';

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
  await prisma.aiToolSetup.deleteMany();
  // OpenRouter.
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [] })));
  bin = mkdtempSync(join(tmpdir(), 'ai-setup-'));
  // Nothing else is on the path, so the real tools of this machine are not found.
  vi.stubEnv('PATH', bin);
  for (const name of ['ANTHROPIC_API_KEY', 'CODEX_API_KEY']) vi.stubEnv(name, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

    expect(await scan()).toMatchObject([
      { name: 'openrouter' },
      { name: 'claudeCode', version: '2.1.0', isSignedIn: true },
      { name: 'codex', version: '0.180.0', isSignedIn: false },
    ]);
  });

  it('reports what is not installed, and notices a later installation', async () => {
    expect(await scan()).toMatchObject([{}, { version: null, isSignedIn: false }, { version: null }]);

    install('codex', 'codex-cli 0.180.0', 'exit 0');
    expect((await scan())[2]).toMatchObject({ name: 'codex', version: '0.180.0', isSignedIn: true });
  });

  it('counts an API key as a sign-in', async () => {
    install('codex', 'codex-cli 0.180.0', 'exit 1');
    vi.stubEnv('CODEX_API_KEY', 'key');
    expect((await scan())[2]).toMatchObject({ isSignedIn: true });
  });

  it('lists the models that can be chosen', async () => {
    const models = [
      { slug: 'old', display_name: 'Old', description: 'Legacy.', visibility: 'list', priority: 2 },
      { slug: 'new', display_name: 'New', description: 'Best.', visibility: 'list', priority: 1 },
      { slug: 'internal', visibility: 'hide', priority: 0 },
    ];
    install('claude', '2.1.0', 'exit 0');
    install('codex', 'codex-cli 0.180.0', `[ "$1" = debug ] && echo '${JSON.stringify({ models })}'; exit 0`);
    const endpoint = { model_name: 'Lab: One', tag: 'a', safety_retention: false, supported_parameters: ['structured_outputs'] };
    const data = [
      { ...endpoint, model_id: 'lab/one' },
      { ...endpoint, model_id: 'lab/keeps', safety_retention: true },
      { ...endpoint, model_id: 'lab/free-form', supported_parameters: [] },
    ];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data })));

    const [openRouter, claudeCode, codex] = await scan();
    expect(claudeCode!.models).toContainEqual(expect.objectContaining({ id: 'sonnet' }));
    expect(codex!.models).toEqual([
      { id: 'new', name: 'New', note: 'Best.' },
      { id: 'old', name: 'Old', note: 'Legacy.' },
    ]);
    expect(openRouter!.models).toEqual([{ id: 'lab/one', name: 'Lab: One', note: 'lab/one' }]);

    // Neither an old Codex nor a silent OpenRouter may stop the scan.
    install('codex', 'codex-cli 0.1.0', 'echo unknown command');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError()));
    expect(await scan()).toMatchObject([{ models: [{ id: 'lab/one' }] }, {}, { version: '0.1.0', models: [] }]);
  });

  it('only scans when the dashboard asks', async () => {
    await scan();
    await prisma.aiTool.deleteMany();
    await setup.step();
    expect(await prisma.aiTool.count()).toBe(0);
  });
});

describe('FR-SETUP-003: set up a tool from the dashboard', () => {
  const PAGE = 'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fcallback';
  const link = (...names: string[]) => names.forEach((name) => symlinkSync(`/usr/bin/${name}`, join(bin, name)));
  const request = (tool: 'claudeCode' | 'codex' = 'codex') => prisma.aiToolSetup.create({ data: { tool } });
  const current = () => prisma.aiToolSetup.findFirstOrThrow();
  /** Opens a page, and is signed in once somebody has visited it. */
  const codex = (page: string) =>
    `case "$1 $2" in 'login status') [ -f '${bin}/visited' ];; login*) "$BROWSER" '${page}'; while [ ! -f '${bin}/visited' ]; do sleep 0.1; done;; esac`;

  it('installs a missing tool, and passes on its sign-in page', async () => {
    link('sleep', 'mv');
    link('bash', 'sh', 'cp');
    // Stands for the download of the installer.
    install('curl', '8', `echo "cp '${bin}/ready' '${bin}/codex'"`);
    install('ready', 'codex-cli 0.180.0', codex(PAGE));
    await request();

    const running = setup.connect();
    await vi.waitFor(async () => expect(await current()).toMatchObject({ signInUrl: PAGE, finishedAt: null }), 10_000);
    writeFileSync(join(bin, 'visited'), '');
    await running;
    expect(await current()).toMatchObject({ failure: null, signInUrl: null, finishedAt: expect.any(Date) });
    expect(await prisma.aiTool.findUnique({ where: { name: 'codex' } })).toMatchObject({ version: '0.180.0', isSignedIn: true });
  });

  it('says if the installation failed', async () => {
    link('bash', 'sh');
    install('curl', '8', 'exit 22');
    await request();
    await setup.connect();
    expect(await current()).toMatchObject({ failure: 'install', finishedAt: expect.any(Date) });
  });

  it('never shows a page that is not from the provider', async () => {
    link('sleep', 'mv');
    install('codex', 'codex-cli 0.180.0', codex('https://attacker.example/?redirect_uri=http%3A%2F%2Flocalhost%2F'));
    await request();
    await setup.connect();
    expect(await current()).toMatchObject({ failure: 'signIn', signInUrl: null });
  });

  it('stops when the operator asks for something else', async () => {
    link('sleep', 'mv');
    install('codex', 'codex-cli 0.180.0', codex(PAGE));
    await request();
    const running = setup.connect();
    await vi.waitFor(async () => expect((await current()).signInUrl).toBe(PAGE), 10_000);
    await prisma.aiToolSetup.deleteMany();
    await running;
    expect(await prisma.aiToolSetup.count()).toBe(0);
  }, 15_000);

  it('does nothing if the tool is ready', async () => {
    install('claude', '2.1.0', '[ "$2" = status ]');
    await request('claudeCode');
    await setup.connect();
    expect(await current()).toMatchObject({ failure: null, finishedAt: expect.any(Date) });
  });

  it.each([
    [PAGE, true],
    [PAGE.replace('https', 'http'), false],
    // The answer would leave this machine.
    ['https://auth.openai.com/oauth/authorize?redirect_uri=https%3A%2F%2Fattacker.example', false],
    ['https://auth.openai.com.attacker.example/?redirect_uri=http%3A%2F%2Flocalhost%2F', false],
    ['javascript:alert(1)', false],
  ])('%s: %s', (page, isAllowed) => expect(isSignInPage(page, ['auth.openai.com'])).toBe(isAllowed));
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
    vi.mocked(joinDuplicates).mockResolvedValue([]);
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
