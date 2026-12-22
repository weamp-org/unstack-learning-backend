import { Injectable, Logger } from '@nestjs/common';
import { clerkClient } from '@clerk/express';
import { verifyWebhook } from '@clerk/express/webhooks';
import { Request, Response } from 'express';

import { PrismaService } from '../prisma/prisma.service';

const supportedClerkEvents = {
  userCreated: 'user.created',
  userUpdated: 'user.updated',
  userDeleted: 'user.deleted',
} as const;

class MissingEmailError extends Error {}

@Injectable()
export class WebhooksService {
  private logger = new Logger(WebhooksService.name);

  constructor(private readonly prismaService: PrismaService) {}

  private async resolveClerkUser(userClerkId: string) {
    const clerkUser = await clerkClient.users.getUser(userClerkId);

    const name = clerkUser.fullName ?? clerkUser.username ?? 'Anonymous';
    const email =
      clerkUser.primaryEmailAddress?.emailAddress ??
      clerkUser.emailAddresses?.[0]?.emailAddress;

    if (!email) {
      throw new MissingEmailError(
        `Clerk user ${userClerkId} is missing an email address`,
      );
    }

    // Clerk always serves an image URL (a generated avatar when the user
    // hasn't uploaded one); null only if the SDK ever omits it.
    const imageUrl = clerkUser.imageUrl ?? null;

    return { name, email, imageUrl };
  }

  private async upsertClerkUser(userClerkId: string) {
    const { name, email, imageUrl } = await this.resolveClerkUser(userClerkId);

    await this.prismaService.user.upsert({
      where: { id: userClerkId },
      update: { name, email, imageUrl },
      create: {
        id: userClerkId,
        name,
        email,
        imageUrl,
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
    // deleteMany is idempotent: Clerk retries failed deliveries, and a repeat
    // user.deleted must not fail with P2025.
    const { count } = await this.prismaService.user.deleteMany({
      where: { id: userClerkId },
    });

    if (count === 0) {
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
      event = await verifyWebhook(req);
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
