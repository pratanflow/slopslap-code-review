import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { CONFIG, type GitHubAppSettings, PrismaService, recordSecurityEvent, saveGitHubApp } from '@slopslap/backend';
import type { Request, Response } from 'express';
import type { BaseConfig } from '../config/config.js';
import { AccessDenials } from '../operations/access-denials.js';
import {
  checkEnteredApp,
  createManifest,
  CREATED_PATH,
  newAppPage,
  receiveCreatedApp,
  RegistrationError,
} from './github-registration.js';
import { SetupChange } from './setup-change.js';
import { SetupProof } from './setup-proof.js';

/** The webhooks belong to the App and not to the browser, so this marks the state that GitHub sends back. */
const WITH_WEBHOOKS = '.webhooks';

/** Connects a GitHub App. Only exists while there is none. */
@Controller()
export class GitHubAppController {
  private readonly proof: SetupProof;

  constructor(
    @Inject(CONFIG) private readonly config: BaseConfig,
    private readonly prisma: PrismaService,
    private readonly denials: AccessDenials,
    private readonly change: SetupChange,
  ) {
    this.proof = new SetupProof(config);
  }

  /** Return what the browser must send to GitHub to create the App. */
  @Post('setup/github-app')
  @HttpCode(200)
  async describe(@Req() request: Request, @Body() body?: { organization?: unknown; receivesWebhooks?: unknown }) {
    await this.requireProof(request);
    const organization = body?.organization || null;
    // The rules of GitHub for the names of accounts.
    if (organization !== null && !(typeof organization === 'string' && /^[a-z\d][a-z\d-]{0,38}$/i.test(organization))) {
      throw new BadRequestException();
    }
    const receivesWebhooks = body?.receivesWebhooks === true;
    if (receivesWebhooks && !this.config.apiUrl.startsWith('https:')) throw new BadRequestException();
    const state = this.proof.createState(request) + (receivesWebhooks ? WITH_WEBHOOKS : '');
    return {
      page: newAppPage(organization, state),
      manifest: JSON.stringify(createManifest(this.config, receivesWebhooks)),
    };
  }

  /** GitHub sends the browser here after it created the App. */
  @Get(CREATED_PATH)
  async receive(
    @Req() request: Request,
    @Res() response: Response,
    @Query('code') code?: unknown,
    @Query('state') state?: unknown,
  ) {
    const back = (problem?: string) => {
      response.redirect(303, `${this.config.webUrl}/setup?${problem ? `problem=${problem}` : 'connected=1'}`);
    };
    const receivesWebhooks = typeof state === 'string' && state.endsWith(WITH_WEBHOOKS);
    const signature = receivesWebhooks ? state.slice(0, -WITH_WEBHOOKS.length) : state;
    if (typeof signature !== 'string' || !this.proof.isStateValid(request, signature)) {
      await this.denials.record({ action: 'configure' });
      return back('expired');
    }
    if (typeof code !== 'string') return back('invalid');
    try {
      const app = await receiveCreatedApp(code, receivesWebhooks);
      await this.save(app, response, () => back());
    } catch (error) {
      if (!(error instanceof RegistrationError)) throw error;
      back(error.reason);
    }
  }

  /** The way for people whose GitHub does not accept the manifest. */
  @Post('setup/github-app/manual')
  async enter(@Req() request: Request, @Res() response: Response, @Body() body?: Record<string, unknown>) {
    await this.requireProof(request);
    const read = (name: string) => {
      const value = body?.[name];
      return typeof value === 'string' ? value.trim() : '';
    };
    const webhookSecret = read('webhookSecret') || null;
    const entered = { appId: read('appId'), clientSecret: read('clientSecret'), privateKey: read('privateKey') };
    const isComplete = /^\d+$/.test(entered.appId) && entered.clientSecret && entered.privateKey;
    if (!isComplete || (webhookSecret && webhookSecret.length < 32)) throw new BadRequestException();
    try {
      const app = await checkEnteredApp({ ...entered, webhookSecret });
      await this.save(app, response, () => response.status(204).end());
    } catch (error) {
      if (!(error instanceof RegistrationError)) throw error;
      response.status(422).json({ reason: error.reason });
    }
  }

  private async save(app: GitHubAppSettings, response: Response, answer: () => void): Promise<void> {
    await saveGitHubApp(this.prisma, this.config.setup!.installationKey, app);
    await recordSecurityEvent(this.prisma, { action: 'configure', outcome: 'succeeded' });
    // The API starts again with the App, so the browser must have its answer first.
    response.once('close', () => this.change.announce());
    answer();
  }

  private async requireProof(request: Request): Promise<void> {
    if (this.proof.isValid(request)) return;
    await this.denials.record({ action: 'configure' });
    throw new ForbiddenException();
  }
}
