import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import { GitHubUnavailableError } from '../github/github-app.js';

/** Reply 503 without data when GitHub cannot confirm access, so that the user can retry. */
@Catch(GitHubUnavailableError)
export class GitHubUnavailableFilter implements ExceptionFilter {
  private readonly logger = new Logger(GitHubUnavailableFilter.name);

  catch(error: GitHubUnavailableError, host: ArgumentsHost): void {
    this.logger.warn(`Access check failed: ${error.message}`);
    const reply = new ServiceUnavailableException('GitHub could not confirm your access. Try again later.');
    host.switchToHttp().getResponse<Response>().status(reply.getStatus()).json(reply.getResponse());
  }
}
