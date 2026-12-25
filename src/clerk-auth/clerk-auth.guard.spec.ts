import { getAuth, clerkClient } from '@clerk/express';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { CLERK_PROFILE_SYNC_TTL_MS, ClerkAuthGuard } from './clerk-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { UserDeletionService } from '../users/user-deletion.service';

jest.mock('@clerk/express', () => ({
  getAuth: jest.fn(),
  clerkClient: {
    users: {
      getUser: jest.fn(),
    },
  },
}));

const mockGetUser = Reflect.get(clerkClient.users, 'getUser') as jest.Mock;

describe('ClerkAuthGuard', () => {
  let guard: ClerkAuthGuard;
  let mockReflector: { getAllAndOverride: jest.Mock };
  let userFindUnique: jest.Mock;
  let userUpsert: jest.Mock;
  let userUpdate: jest.Mock;
  let deleteUser: jest.Mock;

  const createExecutionContext = (request: unknown): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as ExecutionContext;

  const staleSyncTime = () =>
    new Date(Date.now() - CLERK_PROFILE_SYNC_TTL_MS - 1000);

  beforeEach(() => {
    userFindUnique = jest.fn();
    userUpsert = jest.fn();
    userUpdate = jest.fn();
    deleteUser = jest.fn();
    mockReflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };

    guard = new ClerkAuthGuard(
      {
        user: {
          findUnique: userFindUnique,
          upsert: userUpsert,
          update: userUpdate,
        },
      } as unknown as PrismaService,
      mockReflector as unknown as Reflector,
      { deleteUser } as unknown as UserDeletionService,
    );

    jest.spyOn(guard['logger'], 'warn').mockImplementation(() => {});

    jest.clearAllMocks();
  });

  it('should allow request when userId exists and user is fresh in db', async () => {
    (getAuth as jest.Mock).mockReturnValue({ userId: 'user_123' });
    userFindUnique.mockResolvedValue({
      id: 'user_123',
      clerkSyncedAt: new Date(),
    });
    const request = {};
    const context = createExecutionContext(request);

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(getAuth).toHaveBeenCalledWith(request);
    expect(userFindUnique).toHaveBeenCalledWith({
      where: { id: 'user_123' },
      select: { id: true, clerkSyncedAt: true },
    });
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('should create user from Clerk when userId exists but not in db', async () => {
    const mockClerkUser = {
      fullName: 'John Doe',
      username: 'johndoe',
      primaryEmailAddress: { emailAddress: 'john@example.com' },
      emailAddresses: [{ emailAddress: 'john@example.com' }],
      imageUrl: 'https://img.clerk.com/john-doe',
    };

    (getAuth as jest.Mock).mockReturnValue({ userId: 'user_123' });
    userFindUnique.mockResolvedValue(null);
    mockGetUser.mockResolvedValue(mockClerkUser);
    const request = {};
    const context = createExecutionContext(request);

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(userUpsert).toHaveBeenCalledWith({
      where: { id: 'user_123' },
      update: {},
      create: {
        id: 'user_123',
        name: 'John Doe',
        email: 'john@example.com',
        imageUrl: 'https://img.clerk.com/john-doe',
        clerkSyncedAt: expect.any(Date) as Date,
      },
    });
  });

  it('refreshes a stale user from Clerk and allows the request', async () => {
    const mockClerkUser = {
      fullName: 'John Updated',
      primaryEmailAddress: { emailAddress: 'john+new@example.com' },
      emailAddresses: [{ emailAddress: 'john+new@example.com' }],
      imageUrl: 'https://img.clerk.com/john-new',
    };

    (getAuth as jest.Mock).mockReturnValue({ userId: 'user_123' });
    userFindUnique.mockResolvedValue({
      id: 'user_123',
      clerkSyncedAt: staleSyncTime(),
    });
    mockGetUser.mockResolvedValue(mockClerkUser);
    const context = createExecutionContext({});

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(mockGetUser).toHaveBeenCalledWith('user_123');
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'user_123' },
      data: {
        name: 'John Updated',
        email: 'john+new@example.com',
        imageUrl: 'https://img.clerk.com/john-new',
        clerkSyncedAt: expect.any(Date) as Date,
      },
    });
  });

  it('treats legacy users with no sync timestamp as stale', async () => {
    const mockClerkUser = {
      fullName: 'Legacy User',
      emailAddresses: [{ emailAddress: 'legacy@example.com' }],
      imageUrl: null,
    };

    (getAuth as jest.Mock).mockReturnValue({ userId: 'user_123' });
    userFindUnique.mockResolvedValue({
      id: 'user_123',
      clerkSyncedAt: null,
    });
    mockGetUser.mockResolvedValue(mockClerkUser);
    const context = createExecutionContext({});

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'user_123' },
      data: {
        name: 'Legacy User',
        email: 'legacy@example.com',
        imageUrl: null,
        clerkSyncedAt: expect.any(Date) as Date,
      },
    });
  });

  it('deletes the local row and denies when Clerk reports the user deleted', async () => {
    (getAuth as jest.Mock).mockReturnValue({ userId: 'user_123' });
    userFindUnique.mockResolvedValue({
      id: 'user_123',
      clerkSyncedAt: staleSyncTime(),
    });
    mockGetUser.mockRejectedValue(
      Object.assign(new Error('Not found'), { status: 404 }),
    );
    const context = createExecutionContext({});

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(deleteUser).toHaveBeenCalledWith('user_123');
  });

  it('allows the request with stale data when Clerk refresh fails transiently', async () => {
    (getAuth as jest.Mock).mockReturnValue({ userId: 'user_123' });
    userFindUnique.mockResolvedValue({
      id: 'user_123',
      clerkSyncedAt: staleSyncTime(),
    });
    mockGetUser.mockRejectedValue(new Error('Clerk API unreachable'));
    const context = createExecutionContext({});

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(userUpdate).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it('keeps existing data and throttles next refresh when Clerk user has no email', async () => {
    (getAuth as jest.Mock).mockReturnValue({ userId: 'user_123' });
    userFindUnique.mockResolvedValue({
      id: 'user_123',
      clerkSyncedAt: staleSyncTime(),
    });
    mockGetUser.mockResolvedValue({
      fullName: 'No Email',
      emailAddresses: [],
      imageUrl: null,
    });
    const context = createExecutionContext({});

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'user_123' },
      data: { clerkSyncedAt: expect.any(Date) as Date },
    });
  });

  it('should deny request when userId is null', async () => {
    (getAuth as jest.Mock).mockReturnValue({ userId: null });
    const request = {};
    const context = createExecutionContext(request);

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(getAuth).toHaveBeenCalledWith(request);
    expect(userFindUnique).not.toHaveBeenCalled();
  });

  it('should allow request when route is public', async () => {
    mockReflector.getAllAndOverride.mockReturnValue(true);
    const context = createExecutionContext({});

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(getAuth).not.toHaveBeenCalled();
    expect(userFindUnique).not.toHaveBeenCalled();
  });
});
