import { fork } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { bundle, type Scenario, ScenarioError } from './bundle.js';
import { type Check, describePage, HEIGHT, setUpStage, type StageState, WIDTH } from './stage.js';

const SCRIPT_TIMEOUT_MS = 15_000;
/** How long the finished picture stays, so that people can read it. */
const FINAL_MS = 2_000;
const MAX_ROWS = 200;
const MAX_CHECKS = 20;

export interface Recording {
  checks: Check[];
  /** The files of the repository whose code ran. */
  used: string[];
  /** PNG and WebM as Base64. */
  image: string;
  video: string;
}

/** The functions that setUpStage defines in the page. */
type Stage = { __stage: { draw(state: StageState): void; point(x: number, y: number): void; press(): void } };
type Message = Record<string, any>;

/** Run the script with the code in the folder, and record what happens. */
export async function record(
  scenario: Scenario & { title: string },
  repository: string,
  timeoutMs = SCRIPT_TIMEOUT_MS,
): Promise<Recording> {
  const { code, used } = await bundle(scenario, repository);
  const work = await mkdtemp(join(tmpdir(), 'recording-'));
  // The container is the boundary. Chromium's own sandbox needs rights that the container does not have.
  const browser = await chromium.launch({ args: ['--disable-dev-shm-usage', '--no-sandbox'] });
  try {
    const size = { width: WIDTH, height: HEIGHT };
    const context = await browser.newContext({ viewport: size, recordVideo: { dir: work, size } });
    const page = await context.newPage();
    // The video starts with the page.
    const start = performance.now();
    // An address of its own, because code can need storage or cookies. Nothing is sent.
    await page.route('**/*', (route) =>
      route.request().url() === 'http://app.test/'
        ? route.fulfill({ contentType: 'text/html', body: describePage(scenario.browser) })
        : route.abort(),
    );
    await page.goto('http://app.test/');
    // Some compilers wrap functions in a helper, which the page does not have.
    await page.evaluate(`globalThis.__name ??= (value) => value; (${setUpStage.toString()})()`);

    const state: StageState = { title: scenario.title, rows: [], checks: [], isFinished: false };
    const draw = () => page.evaluate((next) => (window as unknown as Stage).__stage.draw(next), state);
    await draw();
    const finished = Promise.withResolvers<void>();
    const handle = createHandler(page, state, draw, finished, () => Math.round(performance.now() - start));
    let stop = () => {};
    // An endless loop in the page would also block the picture, so nothing is recorded then.
    const timer = setTimeout(() => finished.reject(new ScenarioError(`The script did not end within ${timeoutMs / 1000} seconds.`)), timeoutMs);
    try {
      if (scenario.browser) {
        await page.exposeFunction('__recorder', handle);
        await page.addScriptTag({ content: code, type: 'module' });
      } else {
        const file = join(work, 'script.mjs');
        await writeFile(file, code);
        stop = runInNode(file, handle, finished);
      }
      await finished.promise;
    } finally {
      clearTimeout(timer);
      stop();
    }
    if (state.checks.length === 0) throw new ScenarioError('The script ended without calling check().');
    state.isFinished = true;
    await draw();
    await page.waitForTimeout(FINAL_MS);
    const image = (await page.screenshot()).toString('base64');
    const video = page.video()!;
    await context.close();
    return { checks: state.checks, used, image, video: (await readFile(await video.path())).toString('base64') };
  } finally {
    await browser.close();
    await rm(work, { recursive: true, force: true });
  }
}

/** Do what the script asks for, and keep the picture up to date. */
function createHandler(
  page: Page,
  state: StageState,
  draw: () => Promise<void>,
  finished: Pick<PromiseWithResolvers<void>, 'resolve' | 'reject'>,
  readTime: () => number,
) {
  let partStart = 0;
  let position = { x: 0, y: 0 };
  const cut = (text: unknown, length = 300) => String(text).slice(0, length);
  return async (name: string, value: Message): Promise<void> => {
    switch (name) {
      case 'start':
      case 'mark': {
        if (state.rows.length >= MAX_ROWS) return;
        const start = Number(value.at);
        const isError = value.kind === 'error';
        const row = { id: Number(value.id), kind: cut(value.kind, 20), label: isError ? 'Error' : cut(value.label), start, end: name === 'mark' ? start : null };
        state.rows.push({ ...row, ...(isError && { error: cut(value.label) }) });
        return draw();
      }
      case 'end': {
        const row = state.rows.find(({ id }) => id === value.id);
        if (row) Object.assign(row, { end: Number(value.at), ...(value.error !== undefined && { error: cut(value.error) }) });
        return draw();
      }
      case 'check': {
        const [label, expected, actual] = [cut(value.label), cut(value.expected), cut(value.actual)];
        // Compare the whole values, because only the end can differ.
        if (state.checks.length < MAX_CHECKS) state.checks.push({ label, expected, actual, isMet: value.expected === value.actual, startMs: partStart });
        // The next part starts here, so that its first step is in it.
        partStart = readTime();
        return draw();
      }
      case 'point':
        position = await locate(page, String(value.target), value.isField === true);
        await page.evaluate(({ x, y }) => (window as unknown as Stage).__stage.point(x, y), position);
        await page.mouse.move(position.x, position.y);
        // Let people follow the pointer.
        return page.waitForTimeout(450);
      case 'click':
        await Promise.all([
          page.mouse.click(position.x, position.y),
          page.evaluate(() => (window as unknown as Stage).__stage.press()),
        ]);
        return;
      case 'type':
        await page.keyboard.press('ControlOrMeta+A');
        return page.keyboard.type(String(value.text), { delay: 40 });
      case 'finish':
        return finished.resolve();
      case 'fail':
        return finished.reject(new ScenarioError(cut(value.message, 1000)));
    }
  };
}

/** Find where to click. It does not wait until a button is enabled, because a person can also click before that. */
async function locate(page: Page, target: string, isField: boolean) {
  const app = page.locator('body');
  const byName = isField
    ? app.getByLabel(target).or(app.getByPlaceholder(target))
    : app.getByRole('button', { name: target }).or(app.getByRole('link', { name: target })).or(app.getByText(target));
  let element = (/^[#.[]/.test(target) ? app.locator(target) : byName).first();
  await element.waitFor({ timeout: 2000 }).catch(() => {});
  let box = await element.boundingBox({ timeout: 100 }).catch(() => null);
  if (!box) {
    const names = await listNames(page, isField);
    // A small difference, such as "Pay now!" for "Pay now", is not worth another question to the model.
    const similar = names.flatMap((name, index) => (isSimilar(name, target) ? [index] : []));
    if (similar.length === 1) {
      element = page.locator(isField ? FIELDS : CONTROLS).nth(similar[0]!);
      box = await element.boundingBox({ timeout: 100 }).catch(() => null);
    }
    const known = names.filter(Boolean).slice(0, 20).map((name) => JSON.stringify(name.slice(0, 60)));
    if (!box) throw new Error(`Nothing in the page is called "${target}". It has: ${known.join(', ') || 'nothing'}.`);
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const CONTROLS = 'button, a, [role=button], [role=tab], [role=checkbox], [role=switch], [role=menuitem], summary, label';
const FIELDS = 'input, textarea, select, [contenteditable=true]';

function listNames(page: Page, isField: boolean): Promise<string[]> {
  return page.locator(isField ? FIELDS : CONTROLS).evaluateAll((elements) =>
    elements.map((element) => {
      const label = (element as HTMLInputElement).labels?.[0]?.textContent;
      const name = element.getAttribute('aria-label') ?? label ?? element.getAttribute('placeholder') ?? element.textContent;
      return (name || element.getAttribute('name') || '').replace(/\s+/g, ' ').trim();
    }),
  );
}

/** Whether one name has all the words of the other. */
function isSimilar(name: string, target: string): boolean {
  const [a, b] = [name, target].map((text) => new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)));
  const isPart = (one: Set<string>, other: Set<string>) => one.size > 0 && [...one].every((word) => other.has(word));
  return isPart(a!, b!) || isPart(b!, a!);
}

/** Run a bundled script in its own process, so that a crash or an endless loop does not stop the recording. */
function runInNode(
  file: string,
  handle: (name: string, value: Message) => Promise<void>,
  { reject }: Pick<PromiseWithResolvers<void>, 'reject'>,
): () => void {
  const child = fork(fileURLToPath(new URL('./run-script.js', import.meta.url)), [file], {
    // Only the result may reach the output of this program.
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: [],
    env: {},
  });
  // The process can be gone before it reads an answer, for example after the last one. "exit" reports an early end.
  const answer = (message: object) => child.send(message, () => {});
  child.on('message', ({ id, name, value }: Message) => {
    handle(name, value).then(
      () => answer({ id }),
      (error: Error) => answer({ id, error: error.message }),
    );
  });
  child.on('error', reject);
  child.on('exit', () => reject(new ScenarioError('The process of the script ended early.')));
  return () => child.kill('SIGKILL');
}
