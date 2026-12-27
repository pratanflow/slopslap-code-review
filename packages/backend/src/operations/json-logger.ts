import type { LoggerService } from '@nestjs/common';
import { ConfigError } from '../config.js';
import { currentContext } from './context.js';

type Severity = 'debug' | 'info' | 'warning' | 'error' | 'critical';

/** Where in the code something happened, such as "    at pay (file:///app/pay.js:3:7)". */
const FRAME = /^\s+at .*:\d+:\d+\)?$/;
const MAX_FRAMES = 20;

/**
 * Writes each event as one line of JSON (NFR-OBS-001). Use it for the whole process, so that it also gets what
 * NestJS and the libraries report. It never writes the message of an error, because that can repeat code, a
 * database value, or a credential (NFR-OBS-004).
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly service: 'api' | 'worker',
    private readonly write: (line: string) => void = (line) => process.stdout.write(line),
  ) {}

  log(message: unknown, ...details: unknown[]): void {
    this.report('info', message, details);
  }
  warn(message: unknown, ...details: unknown[]): void {
    this.report('warning', message, details);
  }
  error(message: unknown, ...details: unknown[]): void {
    this.report('error', message, details);
  }
  fatal(message: unknown, ...details: unknown[]): void {
    this.report('critical', message, details);
  }
  debug(): void {}
  verbose(): void {}

  private report(severity: Severity, message: unknown, details: unknown[]): void {
    // NestJS adds the name of the class that reports the event at the end.
    const source = typeof details.at(-1) === 'string' && !isStack(details.at(-1)) ? details.at(-1) : 'process';
    const event = {
      time: new Date().toISOString(),
      severity,
      service: this.service,
      operation: source,
      outcome: severity === 'info' ? 'succeeded' : 'failed',
      ...currentContext(),
      ...describe(message, details),
    };
    this.write(`${JSON.stringify(event)}\n`);
  }
}

/** Report what would otherwise end the process with a raw error message, and then end it. */
export function logCrashes(logger: JsonLogger): void {
  process.on('uncaughtException', (error) => {
    logger.fatal(error);
    process.exit(1);
  });
}

function describe(message: unknown, details: unknown[]): object {
  const error = [message, ...details].find((value) => value instanceof Error);
  if (error) return describeError(error);
  // Some libraries pass the message and the stack of an error separately.
  const stack = details.find(isStack);
  if (stack) return { error: 'Error', stack: readFrames(stack) };
  // Slopslap's own events. Their fields are chosen where they are reported.
  if (typeof message === 'object' && message !== null) return message;
  return { message: String(message) };
}

/** Describe an error without its message. */
export function describeError(error: unknown): object {
  if (!(error instanceof Error)) return { error: 'unknown' };
  const { code } = error as { code?: unknown };
  return {
    error: error.constructor.name,
    // Such as EADDRINUSE. Anything else could be content.
    ...(typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(code) && { code }),
    // Says which setting is wrong, but never its value.
    ...(error instanceof ConfigError && { message: error.message }),
    stack: readFrames((error.stack ?? '').replace(error.message, '')),
  };
}

function isStack(value: unknown): value is string {
  return typeof value === 'string' && value.split('\n').some((line) => FRAME.test(line));
}

function readFrames(stack: string): string[] {
  const frames = stack.split('\n').filter((line) => FRAME.test(line));
  return frames.slice(0, MAX_FRAMES).map((line) => line.trim());
}
