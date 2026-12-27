import { describeError, inContext, JsonLogger } from '@slopslap/backend';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';

let lines: string[];
const logger = new JsonLogger('api', (line) => lines.push(line));
const event = () => JSON.parse(lines[0]!);

beforeEach(() => {
  lines = [];
});

describe('NFR-OBS-001: structured events', () => {
  it('writes one line with the time, severity, operation, outcome, and IDs', async () => {
    await inContext({ requestId: 'q1' }, () =>
      inContext({ reviewId: 'r1', attempt: 2 }, async () => {
        await Promise.resolve();
        logger.warn({ operation: 'verification', outcome: 'failed', category: 'unusable' }, 'Trace');
      }),
    );

    expect(lines).toHaveLength(1);
    expect(lines[0]!.endsWith('}\n')).toBe(true);
    expect(event()).toEqual({
      time: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      severity: 'warning',
      service: 'api',
      operation: 'verification',
      outcome: 'failed',
      category: 'unusable',
      requestId: 'q1',
      reviewId: 'r1',
      attempt: 2,
    });
  });

  it('keeps a line break inside one line', () => {
    logger.log('First.\nSecond.', 'NestFactory');
    expect(lines[0]!.trim().split('\n')).toHaveLength(1);
    expect(event()).toMatchObject({ severity: 'info', operation: 'NestFactory', message: 'First.\nSecond.' });
  });
});

describe('NFR-OBS-004: errors without their messages', () => {
  class DatabaseError extends Error {
    code = 'P2002';
  }
  const error = new DatabaseError('MARKER in a value\n    at MARKER (code.ts:1:1)', { cause: new Error('MARKER') });

  it.each([
    ['an error', () => logger.error(error, 'ExceptionsHandler')],
    ['an error after a message', () => logger.error('MARKER failed', error, 'ExceptionsHandler')],
    ['a message and a stack', () => logger.error('MARKER', new Error('MARKER').stack, 'ExceptionsHandler')],
  ])('keeps only the kind and the place of %s', (_, report) => {
    report();
    expect(lines.join()).not.toContain('MARKER');
    expect(event()).toMatchObject({ severity: 'error', operation: 'ExceptionsHandler', outcome: 'failed' });
    expect(event().stack[0]).toContain('json-logger.spec.ts');
  });

  it('keeps a code, but no other text in its place', () => {
    expect(describeError(error)).toMatchObject({ error: 'DatabaseError', code: 'P2002' });
    expect(describeError(Object.assign(new Error(), { code: 'const marker = 1' }))).not.toHaveProperty('code');
    expect(describeError('MARKER')).toEqual({ error: 'unknown' });
  });

  it('still says which setting is wrong', () => {
    try {
      loadConfig({ ...process.env, DATABASE_URL: 'MARKER' });
    } catch (failure) {
      logger.fatal(failure);
    }
    expect(event()).toMatchObject({ severity: 'critical', message: expect.stringContaining('DATABASE_URL must be') });
    expect(lines[0]).not.toContain('MARKER');
  });
});
