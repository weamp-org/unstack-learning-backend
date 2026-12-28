import { Injectable, Logger } from '@nestjs/common';

import {
  HelpRequestStatus,
  NotificationType,
} from '../generated/prisma/enums.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

export interface DeletedUserResult {
  deleted: boolean;
}

/// Removes a Clerk-deleted user and everything that must not outlive them:
/// their uploaded objects in R2, and requests they were actively teaching
/// (reopened for another teacher). Shared by the Clerk webhook and the auth
/// guard's missed-webhook fallback.
@Injectable()
export class UserDeletionService {
  private readonly logger = new Logger(UserDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  async deleteUser(clerkId: string): Promise<DeletedUserResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      const accepted = await tx.helpRequest.findMany({
        where: { teacherId: clerkId, status: HelpRequestStatus.ACCEPTED },
        select: { id: true, learnerId: true, subjectId: true },
      });
      const media = await tx.mediaUpload.findMany({
        // Uploads owned by the user (staging drafts and request media). A
        // learner's deletion cascades their requests, so include those rows
        // even if a different owner key slipped in.
        where: {
          OR: [{ ownerId: clerkId }, { request: { learnerId: clerkId } }],
        },
        select: { objectKey: true },
      });

      if (accepted.length > 0) {
        const requestIds = accepted.map((request) => request.id);
        await tx.helpSession.deleteMany({
          where: { requestId: { in: requestIds } },
        });
        await tx.helpFeedback.deleteMany({
          where: { requestId: { in: requestIds } },
        });
        // Give the reopened request a fresh inbox row + push for eligible
        // teachers instead of leaving previously-read/archived rows stale.
        await tx.notification.deleteMany({
          where: {
            requestId: { in: requestIds },
            type: NotificationType.REQUEST_CREATED,
          },
        });
        await tx.helpRequest.updateMany({
          where: { id: { in: requestIds } },
          data: { status: HelpRequestStatus.OPEN, teacherId: null },
        });
      }

      const { count } = await tx.user.deleteMany({
        where: { id: clerkId },
      });

      return {
        count,
        objectKeys: media.map((item) => item.objectKey),
        reopened: accepted,
      };
    });

    if (result.count === 0) return { deleted: false };

    // Storage and notifications are best-effort after the DB commit: the
    // rows are already gone, so failures are logged rather than surfacing as
    // a 500 that would make Clerk retry a no-op deletion.
    try {
      await this.storage.removeMany(result.objectKeys);
    } catch (error) {
      this.logger.warn(`Could not remove deleted user media: ${String(error)}`);
    }
    await Promise.all(
      result.reopened.map(async (request) => {
        try {
          await this.notifications.notifyRequestCreated(
            request.id,
            request.subjectId,
            request.learnerId,
          );
        } catch (error) {
          this.logger.warn(
            `Could not notify teachers for reopened request ${request.id}: ${String(error)}`,
          );
        }
      }),
    );

    return { deleted: true };
  }
}
