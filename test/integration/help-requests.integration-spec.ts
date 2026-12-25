import request from 'supertest';

import { createUser, createSubject, createRequest } from './fixtures.js';
import { useIntegrationHarness } from './harness.js';
import { responseBody } from './http.js';

describe('Help request persistence (integration)', () => {
  const harness = useIntegrationHarness();

  it('persists a request with its links and returns nested data', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);

    const created = await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({
        subjectId: subject.id,
        topic: 'Integration of sums',
        details: 'I keep losing the carry',
        links: [{ url: 'https://example.com/notes' }],
      })
      .expect(201);

    const createdBody = responseBody<{ id: string }>(created);
    const stored = await harness.prisma.helpRequest.findUniqueOrThrow({
      where: { id: createdBody.id },
      include: { links: true, subject: true },
    });
    expect(stored).toMatchObject({
      learnerId: learner.id,
      subjectId: subject.id,
      topic: 'Integration of sums',
      status: 'OPEN',
      teacherId: null,
    });
    expect(stored.links).toHaveLength(1);
    expect(stored.links[0].url).toBe('https://example.com/notes');
    expect(stored.subject.id).toBe(subject.id);

    const read = await request(harness.app.getHttpServer())
      .get(`/api/v1/requests/${createdBody.id}`)
      .set('x-test-user', learner.id)
      .expect(200);
    const readBody = responseBody<{
      links: { url: string }[];
      subject: { id: string };
    }>(read);
    expect(readBody.links[0].url).toBe('https://example.com/notes');
    expect(readBody.subject.id).toBe(subject.id);
  });

  it('rejects an inactive subject without writing anything', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma, { isActive: false });

    await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({ subjectId: subject.id, topic: 'Nope', details: 'Nope' })
      .expect(400);

    await expect(harness.prisma.helpRequest.count()).resolves.toBe(0);
    await expect(harness.prisma.helpLink.count()).resolves.toBe(0);
  });

  it('rejects an unknown subject without writing anything', async () => {
    const learner = await createUser(harness.prisma);

    await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({ subjectId: 'does-not-exist', topic: 'Nope', details: 'Nope' })
      .expect(400);

    await expect(harness.prisma.helpRequest.count()).resolves.toBe(0);
  });

  it('cascades learner deletion through every request-owned row', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });

    const helpRequest = await harness.prisma.helpRequest.create({
      data: {
        learnerId: learner.id,
        subjectId: subject.id,
        topic: 'Cascade me',
        details: 'Details',
        links: { create: [{ url: 'https://example.com/a' }] },
        decisions: {
          create: { teacherId: teacher.id, decision: 'DECLINED' },
        },
        session: { create: { sessionUrl: 'https://meet.example.com/x' } },
        feedback: { create: { rating: 4, comment: 'Good' } },
        notifications: {
          create: {
            recipientId: teacher.id,
            type: 'REQUEST_CREATED',
            actorId: learner.id,
          },
        },
        media: {
          create: {
            ownerId: learner.id,
            kind: 'IMAGE',
            objectKey: `requests/${learner.id}-cascade.jpg`,
            contentType: 'image/jpeg',
            byteSize: 4,
            status: 'READY',
          },
        },
      },
    });

    await harness.prisma.user.delete({ where: { id: learner.id } });

    await expect(
      harness.prisma.helpRequest.count({ where: { id: helpRequest.id } }),
    ).resolves.toBe(0);
    await expect(harness.prisma.helpLink.count()).resolves.toBe(0);
    await expect(harness.prisma.helpRequestDecision.count()).resolves.toBe(0);
    await expect(harness.prisma.helpSession.count()).resolves.toBe(0);
    await expect(harness.prisma.helpFeedback.count()).resolves.toBe(0);
    await expect(harness.prisma.notification.count()).resolves.toBe(0);
    await expect(harness.prisma.mediaUpload.count()).resolves.toBe(0);
  });

  it('keeps the request when the assigned teacher is deleted and nulls the assignment', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });

    const helpRequest = await createRequest(harness.prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
      status: 'ACCEPTED',
      teacherId: teacher.id,
    });
    await harness.prisma.helpRequestDecision.create({
      data: {
        requestId: helpRequest.id,
        teacherId: teacher.id,
        decision: 'ACCEPTED',
      },
    });
    await harness.prisma.helpSession.create({
      data: { requestId: helpRequest.id },
    });
    const notification = await harness.prisma.notification.create({
      data: {
        recipientId: learner.id,
        type: 'REQUEST_ACCEPTED',
        requestId: helpRequest.id,
        actorId: teacher.id,
      },
    });

    await harness.prisma.user.delete({ where: { id: teacher.id } });

    const stored = await harness.prisma.helpRequest.findUniqueOrThrow({
      where: { id: helpRequest.id },
    });
    expect(stored.status).toBe('ACCEPTED');
    expect(stored.teacherId).toBeNull();
    await expect(
      harness.prisma.helpRequestDecision.count({
        where: { requestId: helpRequest.id },
      }),
    ).resolves.toBe(0);
    await expect(
      harness.prisma.helpSession.count({
        where: { requestId: helpRequest.id },
      }),
    ).resolves.toBe(1);

    const storedNotification =
      await harness.prisma.notification.findUniqueOrThrow({
        where: { id: notification.id },
      });
    expect(storedNotification.actorId).toBeNull();
  });
});
