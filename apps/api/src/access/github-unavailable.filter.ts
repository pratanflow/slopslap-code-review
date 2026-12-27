import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { categorize, GitHubUnavailableError } from '@slopslap/backend';
import type { Response } from 'express';

/** Reply 503 without data when GitHub cannot confirm access, so that the user can retry. */
@Catch(GitHubUnavailableError)
export class GitHubUnavailableFilter implements ExceptionFilter {
  private readonly logger = new Logger(GitHubUnavailableFilter.name);

  catch(error: GitHubUnavailableError, host: ArgumentsHost): void {
    this.logger.warn({ operation: 'check access', outcome: 'failed', category: categorize(error) });
    const reply = new ServiceUnavailableException('GitHub could not confirm your access. Try again later.');
    host.switchToHttp().getResponse<Response>().status(reply.getStatus()).json(reply.getResponse());
  }
}
