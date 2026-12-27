import 'reflect-metadata';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, PrismaService } from '@slopslap/backend';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import { AvailabilityChecks } from '../src/operations/availability-checks.js';
import { WorkerModule } from '../src/worker.module.js';

const NOW = new Date('2027-01-03T12:00:01Z');
const minute = (count = 0) => new Date(Date.UTC(2027, 0, 3, 12, count));
const next = (count: number) => new Date(NOW.getTime() + count * 60_000);
const both = { dashboard: true, reviews: true };

let app: INestApplicationContext;
let prisma: PrismaService;
let checks: AvailabilityChecks;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(CONFIG)
    .useValue(loadConfig({ ...process.env, API_URL: 'https://api.test', WEB_URL: 'https://web.test' }))
    .compile();
  app = await moduleRef.init();
  prisma = app.get(PrismaService);
});
beforeEach(async () => {
  await prisma.availabilityCheck.deleteMany();
  checks = new AvailabilityChecks(prisma, app.get(CONFIG));
});
afterEach(() => {
  checks.onApplicationShutdown();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(() => app.close());

type Reply = () => Response;
function stub(ready: Reply = () => Response.json(both), page: Reply = () => new Response('page')) {
  const answer = vi.fn(async (url: string) => (url === 'https://web.test' ? page() : ready()));
  vi.stubGlobal('fetch', answer);
  return answer;
}
const down = () => {
  throw new TypeError('fetch failed');
};
const saved = () => prisma.availabilityCheck.findMany({ orderBy: { minute: 'asc' } });

describe('NFR-REL-004: check the availability', () => {
  it.each<[string, Reply | undefined, Reply | undefined, boolean, boolean]>([
    ['both work', undefined, undefined, true, true],
    ['the dashboard page is down', undefined, down, false, true],
    ['the dashboard page fails', undefined, () => new Response('', { status: 500 }), false, true],
    ['the API is down', down, undefined, false, false],
    ['reviews fail', () => Response.json({ dashboard: true, reviews: false }, { status: 503 }), undefined, true, false],
    ['reading fails', () => Response.json({ dashboard: false, reviews: true }, { status: 503 }), undefined, false, true],
    ['a proxy answers', () => new Response('<h1>Bad gateway</h1>', { status: 502 }), undefined, false, false],
  ])('saves whether %s', async (_, ready, page, dashboard, reviews) => {
    const answer = stub(ready, page);
    await checks.run(NOW);
    expect(await saved()).toEqual([{ minute: minute(), dashboard, reviews }]);
    expect(answer).toHaveBeenCalledWith('https://api.test/health/ready', expect.anything());
  });

  it('counts the first check of a minute if several workers run', async () => {
    stub();
    await checks.run(NOW);
    stub(down);
    await checks.run(new Date(NOW.getTime() + 1000));
    expect(await saved()).toEqual([{ minute: minute(), ...both }]);
  });

  it('saves the checks of a database outage afterwards', async () => {
    stub(down);
    const save = vi.spyOn(prisma.availabilityCheck, 'createMany').mockRejectedValue(new Error('No connection.') as never);
    await expect(checks.run(NOW)).rejects.toThrow();
    await expect(checks.run(next(1))).rejects.toThrow();
    save.mockRestore();
    stub();
    await checks.run(next(2));
    const again = vi.spyOn(prisma.availabilityCheck, 'createMany');
    await checks.run(next(3));
    expect(again.mock.lastCall?.[0]?.data).toHaveLength(1);
    const failed = { dashboard: false, reviews: false };
    expect(await saved()).toEqual([
      { minute: minute(0), ...failed },
      { minute: minute(1), ...failed },
      { minute: minute(2), ...both },
      { minute: minute(3), ...both },
    ]);
  });

  it('runs once in every minute', async () => {
    const answer = stub();
    vi.spyOn(prisma.availabilityCheck, 'createMany').mockResolvedValue({ count: 1 } as never);
    vi.useFakeTimers({ now: new Date('2027-01-03T12:00:30Z') });
    checks.start();
    await vi.advanceTimersByTimeAsync(30_999);
    expect(answer).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(answer).toHaveBeenCalledTimes(8);
    checks.onApplicationShutdown();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(answer).toHaveBeenCalledTimes(8);
  });

  it('stops during a check', async () => {
    let finish = () => {};
    const answer = stub();
    vi.spyOn(prisma.availabilityCheck, 'createMany').mockReturnValue(
      new Promise((resolve) => (finish = () => resolve({ count: 1 }))) as never,
    );
    vi.useFakeTimers({ now: NOW });
    checks.start();
    await vi.advanceTimersByTimeAsync(60_000);
    checks.onApplicationShutdown();
    finish();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(answer).toHaveBeenCalledTimes(2);
  });

  it('does nothing without the address of the API', async () => {
    vi.useFakeTimers();
    const answer = stub();
    new AvailabilityChecks(prisma, loadConfig(process.env)).start();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(answer).not.toHaveBeenCalled();
  });
});
