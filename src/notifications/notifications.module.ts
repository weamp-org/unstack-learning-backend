import { Module } from '@nestjs/common';

import { PushModule } from '../push/push.module.js';
import { EscalationScheduler } from './escalation.scheduler.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [PushModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, EscalationScheduler],
  exports: [NotificationsService],
})
export class NotificationsModule {}
