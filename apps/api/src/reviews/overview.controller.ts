import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';
import { RepositoryConnections } from '../access/repository-connections.js';
import { SessionGuard, type SignedInRequest } from '../auth/session.guard.js';
import { Overview } from './overview.js';

/** Summarizes the reviews of every repository that the user may see now (FR-DASH-001). */
@Controller('overview')
@UseGuards(SessionGuard)
export class OverviewController {
  constructor(
    private readonly connections: RepositoryConnections,
    private readonly overview: Overview,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async show(@Req() request: SignedInRequest) {
    const { repositories, incomplete } = await this.connections.list(request.user.id);
    const administered = repositories.filter(({ permission }) => permission === 'admin');
    const [{ states, ...summary }, tokens] = await Promise.all([
      this.overview.summarize(repositories.map(({ repository }) => repository.id)),
      this.overview.countTokens(administered.map(({ repository }) => repository.id)),
    ]);
    return {
      // The home page also lists them. One answer means one round of checks with GitHub.
      repositories: repositories.map(({ repository: { id, owner, name }, permission }) => ({
        ...{ id, owner, name, permission },
        ...states.get(id),
      })),
      ...summary,
      // One entry per repository and no total, so nobody can work out the usage of a repository that is left out.
      tokenUsage: administered.map(({ repository: { id, owner, name } }) => ({
        repository: { id, owner, name },
        ...(tokens.get(id) ?? { inputTokens: 0, outputTokens: 0, isIncomplete: false }),
      })),
      incomplete,
    };
  }
}
