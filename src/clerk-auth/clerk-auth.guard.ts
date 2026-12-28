import { Request } from 'express';
import { clerkClient, getAuth } from '@clerk/express';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { PrismaService } from '../prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../public/public.decorator';
import { UserDeletionService } from '../users/user-deletion.service';
import { MissingEmailError, resolveClerkProfile } from './clerk-profile';

export const CLERK_PROFILE_SYNC_TTL_MS = 60 * 60 * 1000;

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status?: unknown }).status === 404
  );
}

@Injectable()
export class ClerkAuthGuard implements CanActivate {
  private readonly logger = new Logger(ClerkAuthGuard.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly reflector: Reflector,
    private readonly userDeletion: UserDeletionService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const { userId } = getAuth(request);

    if (!userId) throw new UnauthorizedException();

    await this.ensureUserSynced(userId);

    return true;
  }

  private isStale(clerkSyncedAt: Date | null): boolean {
    if (!clerkSyncedAt) return true;

    return Date.now() - clerkSyncedAt.getTime() >= CLERK_PROFILE_SYNC_TTL_MS;
  }

  private async ensureUserSynced(clerkId: string) {
    const existingUser = await this.prismaService.user.findUnique({
      where: { id: clerkId },
      select: { id: true, clerkSyncedAt: true },
    });

    if (existingUser && !this.isStale(existingUser.clerkSyncedAt)) return;

    if (!existingUser) {
      const clerkUser = await clerkClient.users.getUser(clerkId);
      const { name, email, imageUrl } = resolveClerkProfile(clerkId, clerkUser);

      await this.prismaService.user.upsert({
        where: { id: clerkId },
        update: {},
        create: {
          id: clerkId,
          name,
          email,
          imageUrl,
          clerkSyncedAt: new Date(),
        },
      });
      return;
    }

    // Stale row: refresh from Clerk as a backstop for missed webhook events.
    let clerkUser: Awaited<ReturnType<typeof clerkClient.users.getUser>>;
    try {
      clerkUser = await clerkClient.users.getUser(clerkId);
    } catch (error) {
      if (isNotFoundError(error)) {
        // The Clerk user was deleted while the user.deleted webhook was missed.
        await this.userDeletion.deleteUser(clerkId);
        throw new UnauthorizedException();
      }

      // Reconciliation is best-effort; a Clerk outage must not break requests.
      this.logger.warn(
        `Failed to refresh Clerk profile for user "${clerkId}": ${(error as Error).message}`,
      );
      return;
    }

    let profile: ReturnType<typeof resolveClerkProfile>;
    try {
      profile = resolveClerkProfile(clerkId, clerkUser);
    } catch (error) {
      if (error instanceof MissingEmailError) {
        // Keep the existing row usable and throttle the next attempt.
        this.logger.warn(error.message);
        await this.prismaService.user.update({
          where: { id: clerkId },
          data: { clerkSyncedAt: new Date() },
        });
        return;
      }

      throw error;
    }

    await this.prismaService.user.update({
      where: { id: clerkId },
      data: { ...profile, clerkSyncedAt: new Date() },
    });
  }
}
