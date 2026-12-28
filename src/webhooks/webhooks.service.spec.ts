import { Test } from '@nestjs/testing';
import { Request, Response } from 'express';
import { clerkClient } from '@clerk/express';
import { verifyWebhook } from '@clerk/express/webhooks';

import { WebhooksService } from './webhooks.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserDeletionService } from '../users/user-deletion.service';

jest.mock('@clerk/express', () => ({
  clerkClient: {
    users: {
      getUser: jest.fn(),
    },
  },
}));

jest.mock('@clerk/express/webhooks', () => ({
  verifyWebhook: jest.fn(),
}));

const mockVerifyWebhook = verifyWebhook as jest.Mock;
const mockGetUser = Reflect.get(clerkClient.users, 'getUser') as jest.Mock;

function createMockResponse(): { res: Response; sendStatus: jest.Mock } {
  const sendStatus = jest.fn();
  const res = { sendStatus } as unknown as Response;
  return { res, sendStatus };
}

describe('WebhooksService', () => {
  let service: WebhooksService;
  let prismaService: {
    user: {
      upsert: jest.Mock;
      deleteMany: jest.Mock;
    };
  };
  let mockUserUpsert: jest.Mock;
  let mockDeleteUser: jest.Mock;

  const mockClerkUser = {
    fullName: 'John Doe',
    emailAddresses: [{ emailAddress: 'john@example.com' }],
    imageUrl: 'https://img.clerk.com/john-doe',
  };

  const mockReq = () => ({}) as Request;

  beforeEach(async () => {
    mockDeleteUser = jest.fn();
    const module = await Test.createTestingModule({
      providers: [
        WebhooksService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              upsert: jest.fn(),
              deleteMany: jest.fn(),
            },
          },
        },
        {
          provide: UserDeletionService,
          useValue: { deleteUser: mockDeleteUser },
        },
      ],
    }).compile();

    service = module.get(WebhooksService);
    prismaService = module.get(PrismaService);
    mockUserUpsert = prismaService.user.upsert;

    jest.spyOn(service['logger'], 'log').mockImplementation(() => {});
    jest.spyOn(service['logger'], 'warn').mockImplementation(() => {});
    jest.spyOn(service['logger'], 'error').mockImplementation(() => {});

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('handleClerkWebhook', () => {
    describe('user.created', () => {
      it('creates the user in db and returns 204', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'user.created',
          data: { id: 'clerk_123' },
        });
        mockGetUser.mockResolvedValue(mockClerkUser);

        await service.handleClerkWebhook(req, res);

        expect(mockUserUpsert).toHaveBeenCalledWith({
          where: { id: 'clerk_123' },
          update: {
            name: 'John Doe',
            email: 'john@example.com',
            imageUrl: 'https://img.clerk.com/john-doe',
            clerkSyncedAt: expect.any(Date) as Date,
          },
          create: {
            id: 'clerk_123',
            name: 'John Doe',
            email: 'john@example.com',
            imageUrl: 'https://img.clerk.com/john-doe',
            clerkSyncedAt: expect.any(Date) as Date,
          },
        });
        expect(sendStatus).toHaveBeenCalledWith(204);
      });
    });

    describe('user.updated', () => {
      it('upserts the user in db and returns 204', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'user.updated',
          data: { id: 'clerk_123' },
        });
        mockGetUser.mockResolvedValue(mockClerkUser);

        await service.handleClerkWebhook(req, res);

        expect(mockUserUpsert).toHaveBeenCalledWith({
          where: { id: 'clerk_123' },
          update: {
            name: 'John Doe',
            email: 'john@example.com',
            imageUrl: 'https://img.clerk.com/john-doe',
            clerkSyncedAt: expect.any(Date) as Date,
          },
          create: {
            id: 'clerk_123',
            name: 'John Doe',
            email: 'john@example.com',
            imageUrl: 'https://img.clerk.com/john-doe',
            clerkSyncedAt: expect.any(Date) as Date,
          },
        });
        expect(sendStatus).toHaveBeenCalledWith(204);
      });
    });

    describe('user.deleted', () => {
      it('deletes the user and returns 204 when user exists', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'user.deleted',
          data: { id: 'clerk_123' },
        });
        mockDeleteUser.mockResolvedValue({ deleted: true });

        await service.handleClerkWebhook(req, res);

        expect(mockDeleteUser).toHaveBeenCalledWith('clerk_123');
        expect(sendStatus).toHaveBeenCalledWith(204);
      });

      it('returns 204 without failing when user does not exist', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'user.deleted',
          data: { id: 'clerk_123' },
        });
        mockDeleteUser.mockResolvedValue({ deleted: false });

        await service.handleClerkWebhook(req, res);

        expect(mockDeleteUser).toHaveBeenCalledWith('clerk_123');
        expect(sendStatus).toHaveBeenCalledWith(204);
      });
    });

    describe('raw body verification', () => {
      it('verifies against the untouched raw body, not the parsed object', async () => {
        const rawBody = Buffer.from(
          '{ "type": "unknown.event", "data": {"id":"clerk_123"} }',
        );
        const req = {
          body: { type: 'unknown.event', data: { id: 'clerk_123' } },
          rawBody,
        } as unknown as Request;
        const { res, sendStatus } = createMockResponse();
        mockVerifyWebhook.mockResolvedValue({
          type: 'unknown.event',
          data: { id: 'clerk_123' },
        });

        await service.handleClerkWebhook(req, res);

        const passed = (
          mockVerifyWebhook.mock.calls as unknown[][]
        )[0]?.[0] as {
          body?: unknown;
        };
        expect(passed.body).toBe(rawBody);
        expect(sendStatus).toHaveBeenCalledWith(204);
      });
    });

    describe('error handling', () => {
      it('returns 400 when verifyWebhook throws', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockRejectedValue(new Error('Invalid signature'));

        await service.handleClerkWebhook(req, res);

        expect(sendStatus).toHaveBeenCalledWith(400);
        expect(mockGetUser).not.toHaveBeenCalled();
      });

      it('returns 400 when user id is missing from event data', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'user.created',
          data: {},
        });

        await service.handleClerkWebhook(req, res);

        expect(sendStatus).toHaveBeenCalledWith(400);
        expect(mockUserUpsert).not.toHaveBeenCalled();
      });

      it('returns 204 for unknown event types', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'unknown.event',
          data: { id: 'clerk_123' },
        });

        await service.handleClerkWebhook(req, res);

        expect(sendStatus).toHaveBeenCalledWith(204);
      });

      it('returns 400 when resolveClerkUser finds no email', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'user.created',
          data: { id: 'clerk_123' },
        });
        mockGetUser.mockResolvedValue({
          fullName: 'John Doe',
          emailAddresses: [],
        });

        await service.handleClerkWebhook(req, res);

        expect(sendStatus).toHaveBeenCalledWith(400);
      });

      it('returns 500 when processing fails so Clerk retries', async () => {
        const req = mockReq();
        const { res, sendStatus } = createMockResponse();

        mockVerifyWebhook.mockResolvedValue({
          type: 'user.created',
          data: { id: 'clerk_123' },
        });
        mockGetUser.mockResolvedValue(mockClerkUser);
        mockUserUpsert.mockRejectedValue(new Error('db down'));

        await service.handleClerkWebhook(req, res);

        expect(sendStatus).toHaveBeenCalledWith(500);
      });
    });
  });
});
