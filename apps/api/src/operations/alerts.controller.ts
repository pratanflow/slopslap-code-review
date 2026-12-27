import { BadGatewayException, Controller, Get, Header, HttpCode, Logger, Post } from '@nestjs/common';
import { PrismaService } from '@slopslap/backend';
import { AlertMailer, MailError } from './alert-mailer.js';
import { Availability } from './availability.js';
import { OPERATIONS_PATH } from './require-operator.js';

const MAX_ALERTS = 20;

/** Shows operators what needs their attention now. configureApp lets only operators reach it. */
@Controller(OPERATIONS_PATH)
export class AlertsController {
  private readonly logger = new Logger(AlertsController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: AlertMailer,
    private readonly availability: Availability,
  ) {}

  @Get('alerts')
  @Header('Cache-Control', 'no-store')
  async list() {
    const alerts = await this.prisma.alert.findMany({ orderBy: { occurredAt: 'desc' }, take: MAX_ALERTS });
    return { isEmailEnabled: this.mailer.isEnabled, alerts };
  }

  @Post('alerts/test')
  @HttpCode(204)
  async sendTest(): Promise<void> {
    try {
      await this.mailer.sendTest();
    } catch (error) {
      if (!(error instanceof MailError)) throw error;
      this.logger.warn({ operation: 'email test', outcome: 'failed', category: error.reason });
      // The name of the problem helps to fix the settings, such as "invalid_from_address".
      throw new BadGatewayException({ statusCode: 502, message: error.message, reason: error.reason });
    }
  }

  @Get('availability')
  @Header('Cache-Control', 'no-store')
  showAvailability() {
    return this.availability.measure(new Date());
  }
}
