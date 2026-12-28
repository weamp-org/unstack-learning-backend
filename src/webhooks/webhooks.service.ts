import { Injectable, Logger } from '@nestjs/common';
import { clerkClient } from '@clerk/express';
import { verifyWebhook } from '@clerk/express/webhooks';
import { Request, Response } from 'express';

import {
  MissingEmailError,
  resolveClerkProfile,
} from '../clerk-auth/clerk-profile';
import { PrismaService } from '../prisma/prisma.service';
import { UserDeletionService } from '../users/user-deletion.service';

/// `@clerk/express`'s verifyWebhook serializes `req.body`, which Express has
/// already parsed and reformatted — so a signed payload whose bytes differ
/// from `JSON.stringify(JSON.parse(...))` would fail verification. Swap in
/// the untouched raw buffer while keeping the rest of the request.
function requestWithRawBody(req: Request): Request {
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || !Buffer.isBuffer(rawBody)) return req;
  return Object.assign(Object.create(req) as Request, { body: rawBody });
}

const supportedClerkEvents = {
  userCreated: 'user.created',
  userUpdated: 'user.updated',
  userDeleted: 'user.deleted',
} as const;

@Injectable()
export class WebhooksService {
  private logger = new Logger(WebhooksService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly userDeletion: UserDeletionService,
  ) {}

  private async upsertClerkUser(userClerkId: string) {
    const clerkUser = await clerkClient.users.getUser(userClerkId);
    const { name, email, imageUrl } = resolveClerkProfile(
      userClerkId,
      clerkUser,
    );
    const profile = { name, email, imageUrl, clerkSyncedAt: new Date() };

    await this.prismaService.user.upsert({
      where: { id: userClerkId },
      update: profile,
      create: {
        id: userClerkId,
        ...profile,
      },
    });
  }

  private async handleUserCreated(userClerkId: string) {
    await this.upsertClerkUser(userClerkId);

    this.logger.log(`User with id "${userClerkId}" has been created`);
  }

  private async handleUserUpdated(userClerkId: string) {
    // Upsert rather than update: a late user.updated can arrive after a missed
    // user.created, and creating the row from current Clerk data heals it.
    await this.upsertClerkUser(userClerkId);

    this.logger.log(`User with id "${userClerkId}" has been updated`);
  }

  private async handleUserDeleted(userClerkId: string) {
    // Idempotent: Clerk retries failed deliveries, and a repeat user.deleted
    // must not fail with P2025.
    const { deleted } = await this.userDeletion.deleteUser(userClerkId);

    if (!deleted) {
      this.logger.warn(
        `User with id "${userClerkId}" not found. Skipping user.deleted event.`,
      );
      return;
    }

    this.logger.log(`User with id "${userClerkId}" has been deleted`);
  }

  async handleClerkWebhook(req: Request, res: Response) {
    let event: Awaited<ReturnType<typeof verifyWebhook>>;

    try {
      event = await verifyWebhook(requestWithRawBody(req));
    } catch (error) {
      this.logger.warn(
        `Webhook verification failed: ${(error as Error).message}`,
      );

      return res.sendStatus(400);
    }

    const userClerkId = event.data?.id;

    if (!userClerkId) {
      this.logger.warn('Missing user id in event data');

      return res.sendStatus(400);
    }

    this.logger.log(
      `Received Clerk event of type "${event.type}" for user with id "${userClerkId}"`,
    );

    try {
      if (event.type === supportedClerkEvents.userCreated) {
        await this.handleUserCreated(userClerkId);
      } else if (event.type === supportedClerkEvents.userUpdated) {
        await this.handleUserUpdated(userClerkId);
      } else if (event.type === supportedClerkEvents.userDeleted) {
        await this.handleUserDeleted(userClerkId);
      } else {
        this.logger.warn(`Unknown event type: ${event.type}`);
      }

      return res.sendStatus(204);
    } catch (error) {
      if (error instanceof MissingEmailError) {
        this.logger.warn(error.message);

        return res.sendStatus(400);
      }

      // Transient processing failures return 5xx so Clerk retries the event.
      this.logger.error((error as Error).message, (error as Error).stack);

      return res.sendStatus(500);
    }
  }
}
