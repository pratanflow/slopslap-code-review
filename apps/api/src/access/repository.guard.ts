import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { SignedInRequest } from '../auth/session.guard.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Repository } from '../generated/prisma/client.js';
import { GitHubUnavailableError } from '../github/github-app.js';
import type { Permission } from './decide-access.js';
import { RepositoryAccess } from './repository-access.js';

export type RepositoryRequest = SignedInRequest & { repository: Repository };

/** The lowest permission that may call a route. Every route behind RepositoryGuard must set it. */
export const RequirePermission = Reflector.createDecorator<Exclude<Permission, 'none'>>();

const RANK: Record<Permission, number> = { none: 0, read: 1, write: 2, admin: 3 };

// Protects routes with a :repositoryId parameter. Use it after SessionGuard, and read
// the repository from the request so that a handler cannot load a different one.
@Injectable()
export class RepositoryGuard implements CanActivate {
  private readonly logger = new Logger(RepositoryGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly access: RepositoryAccess,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride(RequirePermission, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) throw new Error('A route behind RepositoryGuard has no RequirePermission.');

    const request = context.switchToHttp().getRequest<RepositoryRequest>();
    const id = String(request.params.repositoryId);
    const repository = await this.prisma.repository.findUnique({ where: { id } });
    // Use the same reply for a missing repository and a forbidden one, so neither reveals the other.
    if (!repository) throw new NotFoundException();

    const permission = await this.check(request.user.id, repository);
    if (RANK[permission] < RANK[required]) throw new NotFoundException();
    request.repository = repository;
    return true;
  }

  private async check(userId: string, repository: Repository): Promise<Permission> {
    try {
      return await this.access.check(userId, repository);
    } catch (error) {
      if (!(error instanceof GitHubUnavailableError)) throw error;
      this.logger.warn(`Access check failed: ${error.message}`);
      throw new ServiceUnavailableException('GitHub could not confirm your access. Try again later.');
    }
  }
}
