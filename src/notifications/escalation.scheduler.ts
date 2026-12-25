import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

import { NotificationsService } from './notifications.service.js';

/// How often the escalation fallback runs. Well under the 45-minute staleness
/// threshold, so a stale request is picked up shortly after it qualifies.
export const ESCALATION_INTERVAL_MS = 5 * 60_000;

/// Runs `escalateStaleRequests` on a timer instead of as a side effect of the
/// teacher queue read. The uptime health probe keeps the Render instance
/// awake, so the interval keeps ticking; if the process ever sleeps, ticks
/// resume on wake.
///
/// A plain `setInterval` rather than `@nestjs/schedule`: that package ships
/// ESM-only, which Jest (CommonJS) cannot load.
///
/// A second app instance would also tick: the inbox rows stay deduplicated by
/// the unique `[recipientId, requestId, type]` key, but a push could race.
/// Hoist this into a singleton job before scaling past one instance.
@Injectable()
export class EscalationScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(EscalationScheduler.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly notificationsService: NotificationsService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(
      () => void this.escalateStaleRequests(),
      ESCALATION_INTERVAL_MS,
    );
    // The timer alone must not keep the process alive (tests, CLI scripts);
    // the HTTP server already does that in production.
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  async escalateStaleRequests() {
    try {
      const { escalated } =
        await this.notificationsService.escalateStaleRequests();
      if (escalated > 0) {
        this.logger.log(`Escalated ${escalated} stale request notification(s)`);
      }
    } catch (error) {
      this.logger.error(
        'Escalation run failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
