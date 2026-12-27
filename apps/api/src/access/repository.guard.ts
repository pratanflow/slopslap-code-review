import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService, type Repository } from '@slopslap/backend';
import type { SignedInRequest } from '../auth/session.guard.js';
import { AccessDenials } from '../operations/access-denials.js';
import type { Permission } from './decide-access.js';
import { RepositoryAccess } from './repository-access.js';

export type RepositoryRequest = SignedInRequest & {
  repository: Repository;
  /** What the user may do with it. */
  permission: Exclude<Permission, 'none'>;
};

/** The lowest permission that may call a route. Every route behind RepositoryGuard must set it. */
export const RequirePermission = Reflector.createDecorator<Exclude<Permission, 'none'>>();

const RANK: Record<Permission, number> = { none: 0, read: 1, write: 2, admin: 3 };

// Protects routes with a :repositoryId parameter. Use it after SessionGuard, and read
// the repository from the request so that a handler cannot load a different one.
@Injectable()
export class RepositoryGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly access: RepositoryAccess,
    private readonly denials: AccessDenials,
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
    // Use the same reply for a missing, disconnected, or forbidden repository, so none reveals the others.
    const isConnected = repository !== null && !repository.disconnectedAt;
    const permission = isConnected ? await this.access.check(request.user.id, repository) : 'none';
    if (!repository || permission === 'none' || RANK[permission] < RANK[required]) {
      // Without a repository, the ID is any text that the client sent.
      await this.denials.record({ action: 'access', actorId: request.user.id, repositoryId: repository?.id });
      throw new NotFoundException();
    }
    request.repository = repository;
    request.permission = permission;
    return true;
  }
}
