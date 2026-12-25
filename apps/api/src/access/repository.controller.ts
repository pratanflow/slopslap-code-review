import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SessionGuard, type SignedInRequest } from '../auth/session.guard.js';
import type { Repository } from '../generated/prisma/client.js';
import { RepositoryConnections } from './repository-connections.js';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from './repository.guard.js';

@Controller('repositories')
@UseGuards(SessionGuard)
export class RepositoryController {
  constructor(private readonly connections: RepositoryConnections) {}

  @Post()
  @HttpCode(200)
  async connect(@Req() request: SignedInRequest, @Body() body: unknown) {
    const { owner, name } = parseRepositoryName(body);
    return present(await this.connections.connect(request.user.id, owner, name));
  }

  @Get(':repositoryId')
  @UseGuards(RepositoryGuard)
  @RequirePermission('read')
  @Header('Cache-Control', 'no-store')
  show(@Req() { repository }: RepositoryRequest) {
    return present(repository);
  }

  @Post(':repositoryId/disconnect')
  @HttpCode(204)
  @UseGuards(RepositoryGuard)
  @RequirePermission('admin')
  async disconnect(@Req() { repository }: RepositoryRequest): Promise<void> {
    await this.connections.disconnect(repository.id);
  }
}

function present({ id, owner, name }: Repository) {
  return { id, owner, name };
}

// Both values become part of a GitHub URL, so accept only the characters that GitHub allows.
function parseRepositoryName(body: unknown): { owner: string; name: string } {
  const { owner, name } = (body ?? {}) as Record<string, unknown>;
  const isValid = (value: unknown): value is string =>
    typeof value === 'string' && /^[\w.-]{1,100}$/.test(value) && !/^\.+$/.test(value);
  if (!isValid(owner) || !isValid(name)) {
    throw new BadRequestException('Send the repository as {"owner": "...", "name": "..."}.');
  }
  return { owner, name };
}
