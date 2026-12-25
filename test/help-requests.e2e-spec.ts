import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { NotificationsService } from './../src/notifications/notifications.service';
import { PrismaService } from './../src/prisma/prisma.service';
import { PushService } from './../src/push/push.service';
import { createTestApp } from './utils/create-test-app';

describe('HelpRequests (e2e)', () => {
  const subject = { id: 's-1', name: 'Biology', isActive: true };
  const row = {
    id: 'r-1',
    learnerId: 'learner-1',
    subjectId: 's-1',
    topic: 'Mitosis phases',
    details: 'Prophase vs metaphase?',
    links: [],
    media: [],
    subject,
  };

  const txMock = {
    helpRequest: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    mediaUpload: {
      update: jest.fn(),
    },
    helpLink: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    teacherSubject: {
      findFirst: jest.fn(),
    },
    helpRequestDecision: {
      upsert: jest.fn(),
    },
    helpSession: {
      create: jest.fn(),
    },
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
    },
    subject: {
      findUnique: jest.fn(),
    },
    teacherSubject: {
      findFirst: jest.fn(),
    },
    helpRequest: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    mediaUpload: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
    helpLink: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    helpFeedback: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
    },
    helpRequestMessage: {
      findMany: jest.fn(),
      create: jest.fn(),
    },
    helpSession: {
      create: jest.fn(),
      update: jest.fn(),
    },
    helpRequestDecision: {
      upsert: jest.fn(),
    },
    $transaction: jest.fn((callback: (tx: typeof txMock) => unknown) =>
      callback(txMock),
    ),
  };

  const notificationsMock = {
    notifyRequestCreated: jest.fn(),
    notifyRequestAccepted: jest.fn(),
    notifySessionUpdated: jest.fn(),
    notifyFeedbackCreated: jest.fn(),
    notifyMessageCreated: jest.fn(),
    escalateStaleRequests: jest.fn(),
  };

  // Push delivery is covered in push.e2e-spec with a mocked web-push; other
  // suites stub the service so no real push is attempted.
  const pushMock = {
    sendToUser: jest.fn(),
    sendTest: jest.fn(),
  };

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
          .overrideProvider(NotificationsService)
          .useValue(notificationsMock)
          .overrideProvider(PushService)
          .useValue(pushMock),
    });
  }

  describe('as a learner', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'learner-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('POST /api/v1/requests creates a request', async () => {
      prismaMock.subject.findUnique.mockResolvedValue(subject);
      txMock.helpRequest.create.mockResolvedValue({ id: 'r-1' });
      prismaMock.helpRequest.findUniqueOrThrow.mockResolvedValue(row);

      await request(app.getHttpServer())
        .post('/api/v1/requests')
        .send({
          subjectId: 's-1',
          topic: 'Mitosis phases',
          details: 'Prophase vs metaphase?',
        })
        .expect(201)
        .expect(row);
    });

    it('POST rejects requests without details', async () => {
      prismaMock.subject.findUnique.mockResolvedValue(subject);

      await request(app.getHttpServer())
        .post('/api/v1/requests')
        .send({ subjectId: 's-1', topic: 'Help me' })
        .expect(400);
    });

    it('POST accepts a link as the only context', async () => {
      prismaMock.subject.findUnique.mockResolvedValue(subject);
      txMock.helpRequest.create.mockResolvedValue({ id: 'r-1' });
      prismaMock.helpRequest.findUniqueOrThrow.mockResolvedValue(row);

      await request(app.getHttpServer())
        .post('/api/v1/requests')
        .send({
          subjectId: 's-1',
          topic: 'Help me',
          links: [{ url: 'https://example.com/video' }],
        })
        .expect(201)
        .expect(row);
    });

    it('POST rejects inactive subjects', async () => {
      prismaMock.subject.findUnique.mockResolvedValue({
        ...subject,
        isActive: false,
      });

      await request(app.getHttpServer())
        .post('/api/v1/requests')
        .send({ subjectId: 's-1', topic: 'Help me', details: 'Stuck' })
        .expect(400);
    });

    it('GET /api/v1/requests/me returns learner and assigned-teacher requests', async () => {
      prismaMock.helpRequest.findMany.mockResolvedValue([row]);

      await request(app.getHttpServer())
        .get('/api/v1/requests/me')
        .expect(200)
        .expect([row]);
      expect(prismaMock.helpRequest.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            OR: [{ learnerId: 'learner-1' }, { teacherId: 'learner-1' }],
          },
        }),
      );
    });

    it('GET /api/v1/requests/me/last-level returns the latest level', async () => {
      prismaMock.helpRequest.findFirst.mockResolvedValue({ level: 'SHS 2' });

      await request(app.getHttpServer())
        .get('/api/v1/requests/me/last-level')
        .expect(200)
        .expect({ level: 'SHS 2' });
      expect(prismaMock.helpRequest.findFirst).toHaveBeenCalledWith({
        where: { learnerId: 'learner-1' },
        orderBy: { createdAt: 'desc' },
        select: { level: true },
      });
    });

    it('GET /api/v1/requests/me/last-level returns null without requests', async () => {
      prismaMock.helpRequest.findFirst.mockResolvedValue(null);

      await request(app.getHttpServer())
        .get('/api/v1/requests/me/last-level')
        .expect(200)
        .expect({ level: null });
    });

    it('GET /api/v1/requests/:id hides other learners requests', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        ...row,
        learnerId: 'learner-2',
      });
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      prismaMock.teacherSubject.findFirst.mockResolvedValue(null);

      await request(app.getHttpServer())
        .get('/api/v1/requests/r-1')
        .expect(404);
    });
  });

  describe('as a teacher', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'TEACHER',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'teacher-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('GET /api/v1/requests/:id 404s for accepted requests not assigned to the caller', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        ...row,
        status: 'ACCEPTED',
        teacherId: 'teacher-9',
        session: { sessionUrl: 'https://meet.example.com/private' },
      });
      prismaMock.teacherSubject.findFirst.mockResolvedValue({
        teacherId: 'teacher-1',
      });

      await request(app.getHttpServer())
        .get('/api/v1/requests/r-1')
        .expect(404);
      expect(prismaMock.teacherSubject.findFirst).not.toHaveBeenCalled();
    });

    it('GET /api/v1/requests/queue returns matching requests', async () => {
      // The service strips the relation count and surfaces a boolean instead.
      prismaMock.helpRequest.findMany.mockResolvedValue([
        { ...row, subject: { ...subject, _count: { teachers: 1 } } },
      ]);

      await request(app.getHttpServer())
        .get('/api/v1/requests/queue')
        .expect(200)
        .expect([{ ...row, hasTeacher: true }]);
      expect(prismaMock.helpRequest.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            status: 'OPEN',
            learnerId: { not: 'teacher-1' },
            subject: { teachers: { some: { teacherId: 'teacher-1' } } },
            NOT: { decisions: { some: { teacherId: 'teacher-1' } } },
          },
        }),
      );
    });
  });

  describe('accepting and declining', () => {
    let app: INestApplication<App>;

    const openRow = {
      ...row,
      status: 'OPEN',
      teacherId: null,
    };

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'TEACHER',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'teacher-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('PATCH /api/v1/requests/:id/accept accepts an open request', async () => {
      const accepted = {
        ...openRow,
        status: 'ACCEPTED',
        teacherId: 'teacher-1',
      };
      txMock.helpRequest.findUnique.mockResolvedValueOnce(openRow);
      txMock.helpRequest.findUnique.mockResolvedValue(accepted);
      txMock.teacherSubject.findFirst.mockResolvedValue({
        teacherId: 'teacher-1',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/accept')
        .send({ sessionUrl: 'https://meet.google.com/abc' })
        .expect(200)
        .expect(accepted);
    });

    it('PATCH accept 400s for past session times', async () => {
      txMock.helpRequest.findUnique.mockResolvedValue({
        ...openRow,
        status: 'OPEN',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/accept')
        .send({ scheduledAt: '2020-01-01T00:00:00.000Z' })
        .expect(400);
    });

    it('PATCH accept 409s once taken', async () => {
      txMock.helpRequest.findUnique.mockResolvedValue({
        ...openRow,
        status: 'ACCEPTED',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/accept')
        .send({})
        .expect(409);
    });

    it('PATCH /api/v1/requests/:id/decline keeps the request open', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue(openRow);
      prismaMock.teacherSubject.findFirst.mockResolvedValue({
        teacherId: 'teacher-1',
      });
      prismaMock.helpRequestDecision.upsert.mockResolvedValue({});

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/decline')
        .expect(200)
        .expect({ id: 'r-1', declined: true });
    });

    it('PATCH /api/v1/requests/:id/accept forbids accepting your own request', async () => {
      txMock.helpRequest.findUnique.mockResolvedValue({
        ...openRow,
        learnerId: 'teacher-1',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/accept')
        .send({})
        .expect(403);
    });

    it('PATCH accept forbids teachers without the subject', async () => {
      txMock.helpRequest.findUnique.mockResolvedValue(openRow);
      txMock.teacherSubject.findFirst.mockResolvedValue(null);

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/accept')
        .send({})
        .expect(403);
    });
  });

  describe('updating the session', () => {
    let app: INestApplication<App>;

    const acceptedRow = {
      ...row,
      status: 'ACCEPTED',
      teacherId: 'teacher-1',
      session: { id: 'sess-1', requestId: 'r-1' },
    };

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'TEACHER',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'teacher-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('PATCH /api/v1/requests/:id/session updates link and time', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue(acceptedRow);
      prismaMock.helpSession.update.mockResolvedValue({});

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/session')
        .send({ sessionUrl: 'https://meet.google.com/abc' })
        .expect(200);
      expect(prismaMock.helpSession.update).toHaveBeenCalledWith({
        where: { requestId: 'r-1' },
        data: {
          sessionUrl: 'https://meet.google.com/abc',
        },
      });
    });

    it('PATCH /api/v1/requests/:id/session clears the link and time with null', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue(acceptedRow);
      prismaMock.helpSession.update.mockResolvedValue({});

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/session')
        .send({ sessionUrl: null, scheduledAt: null })
        .expect(200);
      expect(prismaMock.helpSession.update).toHaveBeenCalledWith({
        where: { requestId: 'r-1' },
        data: { sessionUrl: null, scheduledAt: null },
      });
    });

    it('PATCH session 404s for uninvolved teachers', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue(acceptedRow);
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'TEACHER',
        clerkSyncedAt: new Date(),
      });
      prismaMock.teacherSubject.findFirst.mockResolvedValue(null);

      const otherApp = await appFor({ authUserId: 'teacher-2' });
      try {
        await request(otherApp.getHttpServer())
          .patch('/api/v1/requests/r-1/session')
          .send({})
          .expect(404);
      } finally {
        await otherApp.close();
      }
    });
  });

  describe('closing', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'learner-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('PATCH /api/v1/requests/:id/close closes for the owner', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue(row);
      prismaMock.helpRequest.update.mockResolvedValue({
        ...row,
        status: 'CLOSED',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1/close')
        .expect(200);
    });
  });

  describe('editing', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'learner-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('PATCH /api/v1/requests/:id updates an open request', async () => {
      const openRow = { ...row, status: 'OPEN' };
      prismaMock.helpRequest.findUnique.mockResolvedValueOnce(openRow);
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        ...openRow,
        topic: 'New topic',
      });
      prismaMock.helpRequest.update.mockResolvedValue({
        ...openRow,
        topic: 'New topic',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1')
        .send({ topic: 'New topic' })
        .expect(200);
    });

    it('PATCH rejects edits once accepted', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        ...row,
        status: 'ACCEPTED',
      });

      await request(app.getHttpServer())
        .patch('/api/v1/requests/r-1')
        .send({ topic: 'Late change' })
        .expect(409);
    });
  });

  describe('feedback', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      app = await appFor({ authUserId: 'learner-1' });
    });

    afterEach(async () => {
      await app.close();
    });

    it('POST /api/v1/requests/:id/feedback saves a rating', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        ...row,
        status: 'ACCEPTED',
      });
      prismaMock.helpFeedback.upsert.mockResolvedValue({
        id: 'f-1',
        requestId: 'r-1',
        rating: 5,
        comment: null,
      });

      await request(app.getHttpServer())
        .post('/api/v1/requests/r-1/feedback')
        .send({ rating: 5 })
        .expect(201);
    });

    it('POST rejects feedback while still open', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        ...row,
        status: 'OPEN',
      });

      await request(app.getHttpServer())
        .post('/api/v1/requests/r-1/feedback')
        .send({ rating: 4 })
        .expect(400);
    });

    it('GET /api/v1/requests/:id/feedback returns the row', async () => {
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        ...row,
        learnerId: 'learner-1',
        teacherId: null,
        status: 'CLOSED',
      });
      prismaMock.helpFeedback.findUnique.mockResolvedValue({
        id: 'f-1',
        requestId: 'r-1',
        rating: 5,
      });

      await request(app.getHttpServer())
        .get('/api/v1/requests/r-1/feedback')
        .expect(200);
    });
  });

  describe('messages', () => {
    const accepted = {
      learnerId: 'learner-1',
      teacherId: 'teacher-1',
      status: 'ACCEPTED',
    };
    const message = {
      id: 'm-1',
      requestId: 'r-1',
      authorId: 'teacher-1',
      body: 'Share your working?',
      createdAt: '2026-01-01T00:00:00.000Z',
      author: { id: 'teacher-1', name: 'Kofi' },
    };

    it('learner reads and posts to the thread', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      prismaMock.helpRequest.findUnique.mockResolvedValue(accepted);
      prismaMock.helpRequestMessage.findMany.mockResolvedValue([message]);
      prismaMock.helpRequestMessage.create.mockResolvedValue(message);
      const app = await appFor({ authUserId: 'learner-1' });
      try {
        await request(app.getHttpServer())
          .get('/api/v1/requests/r-1/messages')
          .expect(200)
          .expect([message]);

        await request(app.getHttpServer())
          .post('/api/v1/requests/r-1/messages')
          .send({ body: '  Here is my working  ' })
          .expect(201)
          .expect(message);
        expect(notificationsMock.notifyMessageCreated).toHaveBeenCalledWith(
          'r-1',
          'teacher-1',
          'learner-1',
          'Here is my working',
        );
      } finally {
        await app.close();
      }
    });

    it('rejects an empty body and a thread with no teacher yet', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      prismaMock.helpRequest.findUnique.mockResolvedValue({
        learnerId: 'learner-1',
        teacherId: null,
        status: 'OPEN',
      });
      const app = await appFor({ authUserId: 'learner-1' });
      try {
        await request(app.getHttpServer())
          .post('/api/v1/requests/r-1/messages')
          .send({ body: '' })
          .expect(400);

        await request(app.getHttpServer())
          .post('/api/v1/requests/r-1/messages')
          .send({ body: 'Hi' })
          .expect(409);
      } finally {
        await app.close();
      }
    });

    it('hides the thread from unrelated teachers', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'TEACHER',
        clerkSyncedAt: new Date(),
      });
      prismaMock.helpRequest.findUnique.mockResolvedValue(accepted);
      const app = await appFor({ authUserId: 'teacher-2' });
      try {
        await request(app.getHttpServer())
          .get('/api/v1/requests/r-1/messages')
          .expect(404);
      } finally {
        await app.close();
      }
    });

    it('lets admins read but not post', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'ADMIN',
        clerkSyncedAt: new Date(),
      });
      prismaMock.helpRequest.findUnique.mockResolvedValue(accepted);
      prismaMock.helpRequestMessage.findMany.mockResolvedValue([message]);
      const app = await appFor({ authUserId: 'admin-1' });
      try {
        await request(app.getHttpServer())
          .get('/api/v1/requests/r-1/messages')
          .expect(200)
          .expect([message]);

        await request(app.getHttpServer())
          .post('/api/v1/requests/r-1/messages')
          .send({ body: 'Hi' })
          .expect(404);
      } finally {
        await app.close();
      }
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

    it('POST /api/v1/requests requires authentication', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/requests')
        .send({ subjectId: 's-1', topic: 'Help me', details: 'Stuck' })
        .expect(401);
    });
  });
});
