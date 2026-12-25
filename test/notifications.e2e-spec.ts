import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from './../src/prisma/prisma.service';
import { PushService } from './../src/push/push.service';
import { createTestApp } from './utils/create-test-app';

describe('Notifications (e2e)', () => {
  const row = {
    id: 'n-1',
    recipientId: 'user-1',
    type: 'REQUEST_CREATED',
    requestId: 'r-1',
    readAt: null,
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    teacherSubject: {
      findMany: jest.fn(),
    },
    teacherAvailability: {
      findMany: jest.fn(),
    },
    helpRequest: {
      findMany: jest.fn(),
    },
    notification: {
      findMany: jest.fn(),
      count: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      createMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
  };

  // Push delivery is covered in push.e2e-spec with a mocked web-push; here
  // the service is stubbed so escalations never attempt a real send.
  const pushMock = {
    sendToUser: jest.fn(),
    sendTest: jest.fn(),
  };

  // The mock object is shared by every test in this file, and Jest may run the
  // tests in any order (`--randomize`). Clear recorded calls before each one so
  // assertions like "archive did not delete the row" only see the current
  // request — otherwise the hard-delete test can run first and poison them.
  beforeEach(() => {
    jest.clearAllMocks();
  });

  function appFor(
    options: { deny?: boolean; authUserId?: string } = {},
  ): Promise<INestApplication<App>> {
    return createTestApp({
      denyAuth: options.deny,
      authUserId: options.authUserId,
      configure: (builder) =>
        builder
          .overrideProvider(PrismaService)
          .useValue(prismaMock)
          .overrideProvider(PushService)
          .useValue(pushMock),
    });
  }

  describe('as a signed-in user', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'user-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('GET /api/v1/notifications/me returns the caller inbox', async () => {
      prismaMock.notification.findMany.mockResolvedValue([row]);

      await request(app.getHttpServer())
        .get('/api/v1/notifications/me')
        .expect(200)
        .expect([row]);
      expect(prismaMock.notification.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { recipientId: 'user-1', archivedAt: null },
        }),
      );
    });

    it('GET /api/v1/notifications/me?archived=true returns the archive', async () => {
      prismaMock.notification.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get('/api/v1/notifications/me?archived=true')
        .expect(200)
        .expect([]);
      expect(prismaMock.notification.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { recipientId: 'user-1', archivedAt: { not: null } },
        }),
      );
    });

    it('GET /api/v1/notifications/me/unread-count returns the count', async () => {
      prismaMock.notification.count.mockResolvedValue(2);

      await request(app.getHttpServer())
        .get('/api/v1/notifications/me/unread-count')
        .expect(200)
        .expect({ count: 2 });
    });

    it('PATCH /api/v1/notifications/:id/read marks a row read', async () => {
      prismaMock.notification.findFirst.mockResolvedValue({
        ...row,
        readAt: null,
      });
      prismaMock.notification.update.mockResolvedValue({
        ...row,
        readAt: '2026-10-18T12:00:00.000Z',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/notifications/n-1/read')
        .expect(200);
      expect(prismaMock.notification.findFirst).toHaveBeenLastCalledWith({
        where: { id: 'n-1', recipientId: 'user-1' },
      });
    });

    it('PATCH read hides other recipients rows', async () => {
      prismaMock.notification.findFirst.mockResolvedValue(null);

      await request(app.getHttpServer())
        .patch('/api/v1/notifications/n-9/read')
        .expect(404);
    });

    it('PATCH /api/v1/notifications/me/read-all marks everything read', async () => {
      let seenWhere: unknown;
      let seenReadAt: unknown;
      prismaMock.notification.updateMany.mockImplementation(
        (args: {
          where: { recipientId: string; readAt: null };
          data: { readAt: Date };
        }) => {
          seenWhere = args.where;
          seenReadAt = args.data.readAt;
          return Promise.resolve({ count: 2 });
        },
      );

      await request(app.getHttpServer())
        .patch('/api/v1/notifications/me/read-all')
        .expect(200);
      expect(seenWhere).toEqual({
        recipientId: 'user-1',
        readAt: null,
        archivedAt: null,
      });
      expect(seenReadAt).toBeInstanceOf(Date);
    });

    it('PATCH /api/v1/notifications/:id/archive archives a row', async () => {
      prismaMock.notification.findFirst.mockResolvedValue({
        ...row,
        archivedAt: null,
      });
      let archivedAt: Date | undefined;
      prismaMock.notification.update.mockImplementation(
        (args: { data: { archivedAt: Date } }) => {
          archivedAt = args.data.archivedAt;
          return Promise.resolve({ ...row, archivedAt });
        },
      );

      await request(app.getHttpServer())
        .patch('/api/v1/notifications/n-1/archive')
        .expect(200);
      expect(archivedAt).toBeInstanceOf(Date);
      expect(prismaMock.notification.update).toHaveBeenLastCalledWith({
        where: { id: 'n-1' },
        data: { archivedAt },
      });
      expect(prismaMock.notification.delete).not.toHaveBeenCalled();
    });

    it('PATCH /api/v1/notifications/:id/restore returns a row to the inbox', async () => {
      prismaMock.notification.findFirst.mockResolvedValue({
        ...row,
        archivedAt: new Date(),
      });
      prismaMock.notification.update.mockResolvedValue({
        ...row,
        archivedAt: null,
      });

      await request(app.getHttpServer())
        .patch('/api/v1/notifications/n-1/restore')
        .expect(200);
      expect(prismaMock.notification.update).toHaveBeenLastCalledWith({
        where: { id: 'n-1' },
        data: { archivedAt: null },
      });
    });

    it('PATCH /api/v1/notifications/me/archive-all archives read rows', async () => {
      let seenWhere: unknown;
      let archivedAt: Date | undefined;
      prismaMock.notification.updateMany.mockImplementation(
        (args: {
          where: { recipientId: string; archivedAt: null };
          data: { archivedAt: Date };
        }) => {
          seenWhere = args.where;
          archivedAt = args.data.archivedAt;
          return Promise.resolve({ count: 3 });
        },
      );

      await request(app.getHttpServer())
        .patch('/api/v1/notifications/me/archive-all')
        .expect(200)
        .expect({ count: 3 });
      expect(seenWhere).toEqual({
        recipientId: 'user-1',
        archivedAt: null,
        readAt: { not: null },
      });
      expect(archivedAt).toBeInstanceOf(Date);
    });

    it('DELETE /api/v1/notifications/archive empties only the archive', async () => {
      prismaMock.notification.deleteMany.mockResolvedValue({ count: 2 });

      await request(app.getHttpServer())
        .delete('/api/v1/notifications/archive')
        .expect(200)
        .expect({ count: 2 });
      expect(prismaMock.notification.deleteMany).toHaveBeenLastCalledWith({
        where: { recipientId: 'user-1', archivedAt: { not: null } },
      });
    });

    it('DELETE /api/v1/notifications/:id hard-deletes a row', async () => {
      prismaMock.notification.findFirst.mockResolvedValue({
        ...row,
        archivedAt: new Date(),
      });
      prismaMock.notification.delete.mockResolvedValue(row);

      await request(app.getHttpServer())
        .delete('/api/v1/notifications/n-1')
        .expect(200)
        .expect({ id: 'n-1', deleted: true });
    });

    it('POST /api/v1/notifications/escalate forbids non-admins', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/notifications/escalate')
        .expect(403);
    });
  });

  describe('as an admin', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'ADMIN',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'admin-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('POST /api/v1/notifications/escalate runs without stale requests', async () => {
      prismaMock.helpRequest.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .post('/api/v1/notifications/escalate')
        .expect(201)
        .expect({ escalated: 0 });
    });
  });

  describe('anonymous', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      app = await appFor({ deny: true });
    });

    afterEach(async () => {
      await app.close();
    });

    it('GET /api/v1/notifications/me requires authentication', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/notifications/me')
        .expect(401);
    });
  });
});
