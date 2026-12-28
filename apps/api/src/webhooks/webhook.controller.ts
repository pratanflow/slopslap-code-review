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
import { AccessDenials } from '../operations/access-denials.js';
import { isSignedByGitHub } from './verify-signature.js';
import { WebhookEvents } from './webhook-events.js';

/** configureApp leaves the body of this path unparsed, because the signature covers its exact bytes. */
export const WEBHOOK_PATH = '/webhooks/github';

@Controller(WEBHOOK_PATH)
export class WebhookController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly events: WebhookEvents,
    private readonly denials: AccessDenials,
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
      this.config.githubWebhookSecret !== null &&
      Buffer.isBuffer(body) &&
      isSignedByGitHub(body, signature, this.config.githubWebhookSecret);
    if (!isTrusted) {
      await this.denials.record({ action: 'deliver' });
      throw new UnauthorizedException();
    }
    if (!id || !event) throw new BadRequestException();

    const isNew = await this.events.receive(id, event, parseObject(body));
    return { status: isNew ? 'accepted' : 'duplicate' };
  }
}

function parseObject(body: Buffer): object {
  let value: unknown;
  try {
    value = JSON.parse(body.toString());
  } catch {
    // Leave value undefined, so it is rejected below.
  }
  if (typeof value !== 'object' || value === null) throw new BadRequestException();
  return value;
}
