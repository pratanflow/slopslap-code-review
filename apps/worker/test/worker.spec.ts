import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { WorkerModule } from '../src/worker.module.js';

// Counts timers that keep the event loop alive. Unreferenced timers
// do not keep the process running, so Node does not list them.
function activeTimers(): number {
  return process.getActiveResourcesInfo().filter((type) => type === 'Timeout').length;
}

describe('worker process lifetime', () => {
  it('holds the event loop open while running and releases it on shutdown', async () => {
    const before = activeTimers();

    const app = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    expect(activeTimers()).toBe(before + 1);

    await app.close();
    expect(activeTimers()).toBe(before);
  });
});
