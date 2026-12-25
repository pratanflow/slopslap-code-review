import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { ReviewSchedule } from './review-schedule.js';

@Module({
  imports: [AccessModule, DatabaseModule],
  providers: [ReviewSchedule],
  exports: [ReviewSchedule],
})
export class ReviewModule {}
