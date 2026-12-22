import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Config } from '../config/config.js';
import { CONFIG } from '../config/config.module.js';
import { PrismaClient } from '../generated/prisma/client.js';

// Connects on the first query, so the API can start and answer liveness
// probes while the database is unavailable.
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(CONFIG) config: Config) {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
