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
import type { Repository } from '@slopslap/backend';
import { SessionGuard, type SignedInRequest } from '../auth/session.guard.js';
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

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: SignedInRequest) {
    const { repositories, incomplete } = await this.connections.list(request.user.id);
    return {
      repositories: repositories.map(({ repository, permission }) => ({ ...present(repository), permission })),
      incomplete,
    };
  }

  // Keep this above ":repositoryId", which would also match its path.
  @Get('available')
  @Header('Cache-Control', 'no-store')
  async listAvailable(@Req() request: SignedInRequest) {
    return { repositories: await this.connections.listAvailable(request.user.id) };
  }

  @Get(':repositoryId')
  @UseGuards(RepositoryGuard)
  @RequirePermission('read')
  @Header('Cache-Control', 'no-store')
  show(@Req() { repository }: RepositoryRequest) {
    return present(repository);
  }

  /** Show the state of the connection to administrators only (FR-DASH-003). */
  @Get(':repositoryId/settings')
  @UseGuards(RepositoryGuard)
  @RequirePermission('admin')
  @Header('Cache-Control', 'no-store')
  async showSettings(@Req() { repository }: RepositoryRequest) {
    return {
      ...present(repository),
      missingPermissions: await this.connections.listMissingPermissions(repository),
    };
  }

  @Post(':repositoryId/disconnect')
  @HttpCode(204)
  @UseGuards(RepositoryGuard)
  @RequirePermission('admin')
  async disconnect(@Req() { user, repository }: RepositoryRequest): Promise<void> {
    await this.connections.disconnect(user.id, repository.id);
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
