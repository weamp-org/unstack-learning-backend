import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { connectVerifiedPrisma } from './db/guard.js';
import { truncateAll } from './db/truncate.js';
import { resolveIntegrationDatabaseUrl } from './env.js';
import {
  createRequest,
  createSubject,
  createUser,
  linkTeacher,
} from './fixtures.js';
import { expectDatabaseError } from './harness.js';

/**
 * Direct Prisma operations only: these assert constraints PostgreSQL enforces,
 * which mocked e2e tests cannot prove.
 */
describe('Database constraints (integration)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await connectVerifiedPrisma(resolveIntegrationDatabaseUrl());
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('enforces unique user emails', async () => {
    const email = 'unique@example.test';
    await createUser(prisma, { email });
    await expectDatabaseError(createUser(prisma, { email }), 'P2002');
  });

  it('enforces unique subject names and slugs', async () => {
    const first = await createSubject(prisma);
    await expectDatabaseError(
      createSubject(prisma, { name: first.name }),
      'P2002',
    );
    await expectDatabaseError(
      createSubject(prisma, { slug: first.slug }),
      'P2002',
    );
  });

  it('enforces the teacher-subject composite key', async () => {
    const teacher = await createUser(prisma, { role: 'TEACHER' });
    const subject = await createSubject(prisma);
    await linkTeacher(prisma, teacher.id, subject.id);
    await expectDatabaseError(
      linkTeacher(prisma, teacher.id, subject.id),
      'P2002',
    );
  });

  it('enforces notification uniqueness per recipient, request and type', async () => {
    const learner = await createUser(prisma);
    const teacher = await createUser(prisma, { role: 'TEACHER' });
    const subject = await createSubject(prisma);
    const helpRequest = await createRequest(prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
    });

    const data = {
      recipientId: teacher.id,
      type: 'REQUEST_CREATED' as const,
      requestId: helpRequest.id,
      actorId: learner.id,
    };
    await prisma.notification.create({ data });
    await expectDatabaseError(prisma.notification.create({ data }), 'P2002');
  });

  it('enforces one session and one feedback row per request', async () => {
    const learner = await createUser(prisma);
    const teacher = await createUser(prisma, { role: 'TEACHER' });
    const subject = await createSubject(prisma);
    const helpRequest = await createRequest(prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
      status: 'ACCEPTED',
      teacherId: teacher.id,
    });

    await prisma.helpSession.create({ data: { requestId: helpRequest.id } });
    await expectDatabaseError(
      prisma.helpSession.create({ data: { requestId: helpRequest.id } }),
      'P2002',
    );

    await prisma.helpFeedback.create({
      data: { requestId: helpRequest.id, rating: 5 },
    });
    await expectDatabaseError(
      prisma.helpFeedback.create({
        data: { requestId: helpRequest.id, rating: 4 },
      }),
      'P2002',
    );
  });

  it('enforces unique media object keys and push endpoints', async () => {
    const owner = await createUser(prisma);
    const other = await createUser(prisma);
    const objectKey = 'requests/unique-key.jpg';

    await prisma.mediaUpload.create({
      data: {
        ownerId: owner.id,
        kind: 'IMAGE',
        objectKey,
        contentType: 'image/jpeg',
        byteSize: 4,
      },
    });
    await expectDatabaseError(
      prisma.mediaUpload.create({
        data: {
          ownerId: owner.id,
          kind: 'IMAGE',
          objectKey,
          contentType: 'image/jpeg',
          byteSize: 4,
        },
      }),
      'P2002',
    );

    const endpoint = 'https://push.example.test/subscription/1';
    await prisma.pushSubscription.create({
      data: { userId: owner.id, endpoint, p256dh: 'key', auth: 'secret' },
    });
    await expectDatabaseError(
      prisma.pushSubscription.create({
        data: { userId: other.id, endpoint, p256dh: 'key', auth: 'secret' },
      }),
      'P2002',
    );
  });

  it('rejects requests that reference a missing learner or subject', async () => {
    const learner = await createUser(prisma);
    const subject = await createSubject(prisma);

    await expectDatabaseError(
      prisma.helpRequest.create({
        data: {
          learnerId: 'missing-learner',
          subjectId: subject.id,
          topic: 'Broken',
          details: 'Broken',
        },
      }),
      'P2003',
    );
    await expectDatabaseError(
      prisma.helpRequest.create({
        data: {
          learnerId: learner.id,
          subjectId: 'missing-subject',
          topic: 'Broken',
          details: 'Broken',
        },
      }),
      'P2003',
    );
  });

  it('rejects teacher links to a missing subject', async () => {
    const teacher = await createUser(prisma, { role: 'TEACHER' });
    await expectDatabaseError(
      linkTeacher(prisma, teacher.id, 'missing-subject'),
      'P2003',
    );
  });

  it('restricts deleting a subject that has requests or teacher links', async () => {
    const learner = await createUser(prisma);
    const subject = await createSubject(prisma);
    const subjectWithTeacher = await createSubject(prisma);
    const teacher = await createUser(prisma, { role: 'TEACHER' });
    await linkTeacher(prisma, teacher.id, subjectWithTeacher.id);
    await createRequest(prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
    });

    await expectDatabaseError(
      prisma.subject.delete({ where: { id: subject.id } }),
      'P2003',
    );
    await expectDatabaseError(
      prisma.subject.delete({ where: { id: subjectWithTeacher.id } }),
      'P2003',
    );
  });

  it('cascades a learner deletion through request-owned rows', async () => {
    const learner = await createUser(prisma);
    const subject = await createSubject(prisma);
    const helpRequest = await createRequest(prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
    });

    await prisma.helpSession.create({ data: { requestId: helpRequest.id } });
    await prisma.helpFeedback.create({
      data: { requestId: helpRequest.id, rating: 5 },
    });
    await prisma.helpLink.create({
      data: { requestId: helpRequest.id, url: 'https://example.com' },
    });

    await prisma.user.delete({ where: { id: learner.id } });

    await expect(
      prisma.helpRequest.count({ where: { id: helpRequest.id } }),
    ).resolves.toBe(0);
    await expect(prisma.helpSession.count()).resolves.toBe(0);
    await expect(prisma.helpFeedback.count()).resolves.toBe(0);
    await expect(prisma.helpLink.count()).resolves.toBe(0);
  });
});
