import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { AuthModule } from '../auth/auth.module.js';
import { BaseConfigModule } from '../config/config.module.js';
import { HealthController } from '../health/health.controller.js';
import { Readiness } from '../health/readiness.js';
import { AccessDenialModule } from '../operations/access-denials.js';
import { AiController } from './ai.controller.js';
import { GitHubAppController } from './github-app.controller.js';
import { MachineController } from './machine.controller.js';
import { OperatorController } from './operator.controller.js';
import { OperatorsController } from './operators.controller.js';
import { SetupChange } from './setup-change.js';
import { SetupController } from './setup.controller.js';
import { UpdateController } from './update.controller.js';

/** The steps of the setup that need a GitHub App. */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [SetupController, OperatorController, AiController, UpdateController, MachineController, OperatorsController],
  providers: [SetupChange],
})
export class SetupModule {}

/** The whole API while no GitHub App is connected. Nobody can sign in yet. */
@Module({
  imports: [BaseConfigModule, DatabaseModule, AccessDenialModule],
  controllers: [HealthController, SetupController, GitHubAppController],
  providers: [Readiness, SetupChange],
})
export class FirstSetupModule {}
