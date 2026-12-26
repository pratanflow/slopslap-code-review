import { Global, Module } from '@nestjs/common';
import { CONFIG } from '@slopslap/backend';
import { loadConfig } from './config.js';

export { CONFIG };

@Global()
@Module({
  providers: [{ provide: CONFIG, useFactory: () => loadConfig(process.env) }],
  exports: [CONFIG],
})
export class ConfigModule {}
