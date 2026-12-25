import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from './../src/prisma/prisma.service';
import { createTestApp } from './utils/create-test-app';

/**
 * Regression coverage for the production validation pipeline in e2e.
 *
 * The harness used to boot without `ValidationPipe`, so DTO rules (whitelist,
 * URL checks, ranges, array caps) were never exercised over HTTP. These tests
 * fail if `configureApplication` stops installing the shared pipe.
 */
describe('DTO validation (e2e)', () => {
  let app: INestApplication<App>;

  const prismaMock = {
    user: { findUnique: jest.fn() },
    subject: { findUnique: jest.fn() },
    helpRequest: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    helpLink: { deleteMany: jest.fn(), createMany: jest.fn() },
    helpFeedback: { upsert: jest.fn() },
    helpSession: { update: jest.fn() },
    mediaUpload: { update: jest.fn(), findMany: jest.fn() },
    teacherSubject: { findFirst: jest.fn() },
    helpRequestDecision: { upsert: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue({
      role: 'STUDENT',
      clerkSyncedAt: new Date(),
    });
    app = await createTestApp({
      authUserId: 'learner-1',
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue(prismaMock),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects unknown DTO fields with the production error shape', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/requests')
      .send({
        subjectId: 's-1',
        topic: 'Help me',
        details: 'Stuck',
        isAdmin: true,
      })
      .expect(400);

    const body = response.body as {
      statusCode: number;
      message: string;
      timestamp: string;
      path: string;
    };
    expect(body).toMatchObject({
      statusCode: 400,
      path: '/api/v1/requests',
    });
    expect(body.message).toContain('isAdmin should not exist');
    expect(typeof body.timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });

  it('rejects an invalid context URL', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/requests')
      .send({
        subjectId: 's-1',
        topic: 'Help me',
        links: [{ url: 'not-a-url' }],
      })
      .expect(400);

    const body = response.body as { message: string };
    expect(body.message).toContain('url');
  });

  it('rejects more than three context links', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/requests')
      .send({
        subjectId: 's-1',
        topic: 'Help me',
        links: [
          { url: 'https://example.com/1' },
          { url: 'https://example.com/2' },
          { url: 'https://example.com/3' },
          { url: 'https://example.com/4' },
        ],
      })
      .expect(400);
  });

  it('rejects a topic longer than the DTO limit', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/requests')
      .send({ subjectId: 's-1', topic: 'x'.repeat(121), details: 'Stuck' })
      .expect(400);
  });

  it.each([0, 6, 1.5])(
    'rejects an invalid feedback rating (%s)',
    async (rating) => {
      await request(app.getHttpServer())
        .post('/api/v1/requests/r-1/feedback')
        .send({ rating })
        .expect(400);
    },
  );

  it('accepts a valid feedback rating', async () => {
    prismaMock.helpRequest.findUnique.mockResolvedValue({
      id: 'r-1',
      learnerId: 'learner-1',
      teacherId: null,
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

  it('coerces primitive body values through the shared transform', async () => {
    prismaMock.helpRequest.findUnique.mockResolvedValue({
      id: 'r-1',
      learnerId: 'learner-1',
      teacherId: null,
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
      .send({ rating: '5' })
      .expect(201);

    const calls = prismaMock.helpFeedback.upsert.mock.calls as unknown as [
      [{ create: { rating: number } }],
    ];
    expect(calls[0][0].create.rating).toBe(5);
  });

  it('rejects an invalid session URL and datetime', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/requests/r-1/session')
      .send({ sessionUrl: 'not-a-url' })
      .expect(400);

    await request(app.getHttpServer())
      .patch('/api/v1/requests/r-1/session')
      .send({ scheduledAt: 'not-a-date' })
      .expect(400);
  });

  it('rejects unknown media upload fields', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/media/uploads')
      .send({
        kind: 'IMAGE',
        contentType: 'image/jpeg',
        byteSize: 1000,
        unexpected: 'nope',
      })
      .expect(400);
  });
});
