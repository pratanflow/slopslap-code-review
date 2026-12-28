import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { type BackendConfig, CONFIG } from '../config.js';
import { PrismaClient } from '../generated/prisma/client.js';

// Connects on the first query, so the API can start and answer liveness
// probes while the database is unavailable.
@Injectable()
export class PrismaService extends PrismaClient implements OnApplicationShutdown {
  constructor(@Inject(CONFIG) config: Pick<BackendConfig, 'databaseUrl'>) {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  }

  // The last shutdown phase. Queue workers finish their reviews in an earlier one and still need the database.
  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
