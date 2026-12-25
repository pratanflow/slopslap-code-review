import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import type { Config } from '../config/config.js';
import { CONFIG } from '../config/config.module.js';
import { PrismaService } from '../database/prisma.service.js';
import { isSignedByGitHub } from './verify-signature.js';

/** configureApp leaves the body of this path unparsed, because the signature covers its exact bytes. */
export const WEBHOOK_PATH = '/webhooks/github';

@Controller(WEBHOOK_PATH)
export class WebhookController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly prisma: PrismaService,
  ) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Body() body: unknown,
    @Headers('x-hub-signature-256') signature?: string,
    @Headers('x-github-delivery') id?: string,
    @Headers('x-github-event') event?: string,
  ) {
    // Without a body, the parser leaves something other than a buffer here.
    const isTrusted =
      Buffer.isBuffer(body) && isSignedByGitHub(body, signature, this.config.githubWebhookSecret);
    if (!isTrusted) throw new UnauthorizedException();
    if (!id || !event) throw new BadRequestException();

    // GitHub reuses the ID when it sends a delivery again. The primary key lets only one through,
    // even when two copies arrive together.
    const { count } = await this.prisma.webhookDelivery.createMany({
      data: { id, event },
      skipDuplicates: true,
    });
    return { status: count === 1 ? 'accepted' : 'duplicate' };
  }
}
