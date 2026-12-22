import request from 'supertest';

import { NotificationsService } from '../../src/notifications/notifications.service.js';
import {
  createRequest,
  createSubject,
  createUser,
  linkTeacher,
} from './fixtures.js';
import { useIntegrationHarness } from './harness.js';
import { responseBody } from './http.js';

describe('Notification persistence (integration)', () => {
  const harness = useIntegrationHarness();

  function notifications(): NotificationsService {
    return harness.app.get(NotificationsService);
  }

  it('fans out to eligible recipients and skips the actor', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    // The actor is also a teacher of the subject: the fan-out must filter them.
    await linkTeacher(harness.prisma, learner.id, subject.id);
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });
    await linkTeacher(harness.prisma, teacher.id, subject.id);
    const admin = await createUser(harness.prisma, { role: 'ADMIN' });

    const created = await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({
        subjectId: subject.id,
        topic: 'Notification fan-out',
        details: 'Details',
      })
      .expect(201);

    const createdBody = responseBody<{ id: string }>(created);
    const rows = await harness.prisma.notification.findMany({
      where: { requestId: createdBody.id, type: 'REQUEST_CREATED' },
    });
    expect(rows.map((row) => row.recipientId).sort()).toEqual(
      [teacher.id, admin.id].sort(),
    );
    expect(rows.every((row) => row.recipientId !== learner.id)).toBe(true);
    expect(rows.every((row) => row.actorId === learner.id)).toBe(true);

    const pushed = harness.ctx.push.sendToUser.mock.calls
      .map(([userId]) => userId)
      .sort();
    expect(pushed).toEqual([teacher.id, admin.id].sort());
  });

  it('does not duplicate rows when the same event is delivered again', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });
    await linkTeacher(harness.prisma, teacher.id, subject.id);
    const admin = await createUser(harness.prisma, { role: 'ADMIN' });
    const helpRequest = await createRequest(harness.prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
    });

    for (let i = 0; i < 3; i += 1) {
      await notifications().notifyRequestCreated(
        helpRequest.id,
        subject.id,
        learner.id,
      );
    }

    await expect(
      harness.prisma.notification.count({
        where: { requestId: helpRequest.id, type: 'REQUEST_CREATED' },
      }),
    ).resolves.toBe(2);
    await expect(
      harness.prisma.notification.count({
        where: { recipientId: teacher.id },
      }),
    ).resolves.toBe(1);
    await expect(
      harness.prisma.notification.count({ where: { recipientId: admin.id } }),
    ).resolves.toBe(1);
  });

  it('keeps archived rows archived and never re-creates them', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });
    await linkTeacher(harness.prisma, teacher.id, subject.id);
    const helpRequest = await createRequest(harness.prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
    });

    await notifications().notifyRequestCreated(
      helpRequest.id,
      subject.id,
      learner.id,
    );
    const row = await harness.prisma.notification.findFirstOrThrow({
      where: { requestId: helpRequest.id, recipientId: teacher.id },
    });

    await request(harness.app.getHttpServer())
      .patch(`/api/v1/notifications/${row.id}/archive`)
      .set('x-test-user', teacher.id)
      .expect(200);

    await notifications().notifyRequestCreated(
      helpRequest.id,
      subject.id,
      learner.id,
    );

    const stored = await harness.prisma.notification.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(stored.archivedAt).not.toBeNull();
    await expect(
      harness.prisma.notification.count({
        where: { requestId: helpRequest.id, recipientId: teacher.id },
      }),
    ).resolves.toBe(1);
  });

  it('escalates a suppressed teacher exactly once, even after they archive', async () => {
    const fixedNow = new Date('2026-11-18T12:00:00.000Z'); // Wed 12:00 Accra
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);

    const availableTeacher = await createUser(harness.prisma, {
      role: 'TEACHER',
    });
    await linkTeacher(harness.prisma, availableTeacher.id, subject.id);

    const suppressedTeacher = await createUser(harness.prisma, {
      role: 'TEACHER',
    });
    await linkTeacher(harness.prisma, suppressedTeacher.id, subject.id);
    // The availability filter only applies to teachers who have opted in with
    // weekly windows; give this teacher a window that covers the fixed instant
    // and an UNAVAILABLE override that closes it.
    await harness.prisma.teacherAvailability.create({
      data: {
        teacherId: suppressedTeacher.id,
        weekday: 3, // 2026-11-18 is a Wednesday
        startTime: '09:00',
        endTime: '17:00',
        timezone: 'Africa/Accra',
      },
    });
    await harness.prisma.teacherAvailabilityOverride.create({
      data: {
        teacherId: suppressedTeacher.id,
        date: '2026-11-18',
        startTime: '00:00',
        endTime: '23:59',
        timezone: 'Africa/Accra',
        kind: 'UNAVAILABLE',
      },
    });

    const admin = await createUser(harness.prisma, { role: 'ADMIN' });
    const helpRequest = await createRequest(harness.prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
      createdAt: new Date(fixedNow.getTime() - 60 * 60 * 1000),
    });

    const fanOut = await notifications().notifyRequestCreated(
      helpRequest.id,
      subject.id,
      learner.id,
      fixedNow,
    );
    expect(fanOut.notified).toEqual(
      expect.arrayContaining([availableTeacher.id, admin.id]),
    );
    expect(fanOut.suppressed).toContain(suppressedTeacher.id);
    await expect(
      harness.prisma.notification.count({
        where: {
          requestId: helpRequest.id,
          recipientId: suppressedTeacher.id,
        },
      }),
    ).resolves.toBe(0);

    const firstEscalation = await notifications().escalateStaleRequests(
      45,
      fixedNow,
    );
    expect(firstEscalation.escalated).toBe(1);
    await expect(
      harness.prisma.notification.count({
        where: {
          requestId: helpRequest.id,
          recipientId: suppressedTeacher.id,
        },
      }),
    ).resolves.toBe(1);

    const secondEscalation = await notifications().escalateStaleRequests(
      45,
      fixedNow,
    );
    expect(secondEscalation.escalated).toBe(0);

    const escalatedRow = await harness.prisma.notification.findFirstOrThrow({
      where: {
        requestId: helpRequest.id,
        recipientId: suppressedTeacher.id,
      },
    });
    await harness.prisma.notification.update({
      where: { id: escalatedRow.id },
      data: { archivedAt: new Date() },
    });

    const thirdEscalation = await notifications().escalateStaleRequests(
      45,
      fixedNow,
    );
    expect(thirdEscalation.escalated).toBe(0);
    await expect(
      harness.prisma.notification.count({
        where: {
          requestId: helpRequest.id,
          recipientId: suppressedTeacher.id,
        },
      }),
    ).resolves.toBe(1);
  });
});
