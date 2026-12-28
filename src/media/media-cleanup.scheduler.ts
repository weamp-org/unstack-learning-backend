import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

import { MediaService } from './media.service.js';

/// How often abandoned unattached uploads are swept. The staging TTL is 24h,
/// so a 6-hour cadence removes them within ~30h while staying cheap.
export const MEDIA_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

/// Removes PENDING/READY uploads that were never attached to a request,
/// including uploads from users who never come back to trigger the lazy
/// per-owner purge. Like EscalationScheduler this is an in-process timer: it
/// relies on the health-check uptime ping keeping the Render instance awake
/// and assumes a single instance. Move it to a singleton job before scaling.
///
/// The R2 `staging/` lifecycle rule remains the object-level backstop if the
/// instance sleeps past the TTL.
@Injectable()
export class MediaCleanupScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(MediaCleanupScheduler.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly mediaService: MediaService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(
      () => void this.cleanupAbandonedUploads(),
      MEDIA_CLEANUP_INTERVAL_MS,
    );
    // The timer alone must not keep the process alive (tests, CLI scripts);
    // the HTTP server already does that in production.
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  async cleanupAbandonedUploads() {
    try {
      const { removed } = await this.mediaService.cleanupAbandonedUploads();
      if (removed > 0) {
        this.logger.log(`Removed ${removed} abandoned upload(s)`);
      }
    } catch (error) {
      this.logger.error(
        'Media cleanup run failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
