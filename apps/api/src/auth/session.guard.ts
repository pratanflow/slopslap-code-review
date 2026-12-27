import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { AccessDenials } from '../operations/access-denials.js';
import type { Auth } from './auth.js';
import { AUTH } from './auth.token.js';

export type SignedInRequest = Request & { user: Auth['$Infer']['Session']['user'] };

// Establishes who the user is. It does not decide which repositories they may access.
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    private readonly denials: AccessDenials,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SignedInRequest>();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) {
      // The dashboard asks for "/me" to find out whether somebody is signed in.
      if (request.path !== '/me') await this.denials.record({ action: 'access' });
      throw new UnauthorizedException();
    }
    request.user = session.user;
    return true;
  }
}
