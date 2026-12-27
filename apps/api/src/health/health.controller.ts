import { Controller, Get, Header, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type Ready, Readiness } from './readiness.js';

@Controller('health')
export class HealthController {
  constructor(private readonly readiness: Readiness) {}

  /** Whether the process runs. */
  @Get()
  check() {
    return { status: 'ok' };
  }

  /** Whether Slopslap can do its work. */
  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async checkReady(@Res({ passthrough: true }) response: Response): Promise<Ready> {
    const ready = await this.readiness.check();
    if (!ready.dashboard || !ready.reviews) response.status(503);
    return ready;
  }
}
