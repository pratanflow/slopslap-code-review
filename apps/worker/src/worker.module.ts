import { Module } from '@nestjs/common';
import { KeepAlive } from './keep-alive.js';

@Module({
  providers: [KeepAlive],
})
export class WorkerModule {}
