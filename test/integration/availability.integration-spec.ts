import request from 'supertest';

import { createUser } from './fixtures.js';
import { useIntegrationHarness } from './harness.js';
import { responseBody } from './http.js';

describe('Teacher availability and overrides (integration)', () => {
  const harness = useIntegrationHarness();

  function postWindow(teacherId: string, body: Record<string, unknown>) {
    return request(harness.app.getHttpServer())
      .post('/api/v1/teachers/me/availability')
      .set('x-test-user', teacherId)
      .send(body);
  }

  function postOverride(teacherId: string, body: Record<string, unknown>) {
    return request(harness.app.getHttpServer())
      .post('/api/v1/teachers/me/overrides')
      .set('x-test-user', teacherId)
      .send(body);
  }

  it('persists windows and returns them ordered by weekday then start time', async () => {
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });

    await postWindow(teacher.id, {
      weekday: 3,
      startTime: '10:00',
      endTime: '11:00',
    }).expect(201);
    await postWindow(teacher.id, {
      weekday: 1,
      startTime: '09:00',
      endTime: '10:00',
    }).expect(201);
    await postWindow(teacher.id, {
      weekday: 1,
      startTime: '08:00',
      endTime: '09:00',
    }).expect(201);

    const response = await request(harness.app.getHttpServer())
      .get('/api/v1/teachers/me/availability')
      .set('x-test-user', teacher.id)
      .expect(200);

    expect(
      (response.body as { weekday: number; startTime: string }[]).map(
        (window) => [window.weekday, window.startTime],
      ),
    ).toEqual([
      [1, '08:00'],
      [1, '09:00'],
      [3, '10:00'],
    ]);

    const stored = await harness.prisma.teacherAvailability.findMany({
      where: { teacherId: teacher.id },
    });
    expect(stored).toHaveLength(3);
    expect(stored.every((window) => window.timezone === 'Africa/Accra')).toBe(
      true,
    );
  });

  it('rejects overlapping windows against persisted records', async () => {
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });

    await postWindow(teacher.id, {
      weekday: 1,
      startTime: '09:00',
      endTime: '10:00',
    }).expect(201);

    await postWindow(teacher.id, {
      weekday: 1,
      startTime: '09:30',
      endTime: '11:00',
    }).expect(409);

    await expect(
      harness.prisma.teacherAvailability.count({
        where: { teacherId: teacher.id },
      }),
    ).resolves.toBe(1);

    // Adjacent windows are not overlaps.
    await postWindow(teacher.id, {
      weekday: 1,
      startTime: '10:00',
      endTime: '11:00',
    }).expect(201);
    await expect(
      harness.prisma.teacherAvailability.count({
        where: { teacherId: teacher.id },
      }),
    ).resolves.toBe(2);
  });

  it('persists overrides and returns them ordered by date then start time', async () => {
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });

    await postOverride(teacher.id, {
      date: '2099-01-02',
      startTime: '10:00',
      endTime: '12:00',
      kind: 'AVAILABLE',
    }).expect(201);
    await postOverride(teacher.id, {
      date: '2099-01-01',
      startTime: '08:00',
      endTime: '09:00',
      kind: 'UNAVAILABLE',
    }).expect(201);

    const response = await request(harness.app.getHttpServer())
      .get('/api/v1/teachers/me/overrides')
      .set('x-test-user', teacher.id)
      .expect(200);

    expect(
      (
        response.body as {
          date: string;
          startTime: string;
          kind: string;
        }[]
      ).map((override) => [override.date, override.startTime, override.kind]),
    ).toEqual([
      ['2099-01-01', '08:00', 'UNAVAILABLE'],
      ['2099-01-02', '10:00', 'AVAILABLE'],
    ]);
  });

  it('purges past overrides on read and keeps current/future ones', async () => {
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });

    await harness.prisma.teacherAvailabilityOverride.createMany({
      data: [
        {
          teacherId: teacher.id,
          date: '2020-01-01',
          startTime: '08:00',
          endTime: '09:00',
          kind: 'UNAVAILABLE',
        },
        {
          teacherId: teacher.id,
          date: '2020-01-02',
          startTime: '08:00',
          endTime: '09:00',
          kind: 'UNAVAILABLE',
        },
        {
          teacherId: teacher.id,
          date: '2099-06-01',
          startTime: '08:00',
          endTime: '09:00',
          kind: 'AVAILABLE',
        },
      ],
    });

    const response = await request(harness.app.getHttpServer())
      .get('/api/v1/teachers/me/overrides')
      .set('x-test-user', teacher.id)
      .expect(200);

    expect(response.body).toHaveLength(1);
    expect((response.body as { date: string }[])[0].date).toBe('2099-06-01');
    await expect(
      harness.prisma.teacherAvailabilityOverride.count({
        where: { teacherId: teacher.id, date: { lt: '2021-01-01' } },
      }),
    ).resolves.toBe(0);
  });

  it("does not let another teacher delete someone else's window", async () => {
    const owner = await createUser(harness.prisma, { role: 'TEACHER' });
    const other = await createUser(harness.prisma, { role: 'TEACHER' });

    const created = await postWindow(owner.id, {
      weekday: 2,
      startTime: '09:00',
      endTime: '10:00',
    }).expect(201);

    const windowId = responseBody<{ id: string }>(created).id;

    await request(harness.app.getHttpServer())
      .delete(`/api/v1/teachers/me/availability/${windowId}`)
      .set('x-test-user', other.id)
      .expect(404);

    await expect(
      harness.prisma.teacherAvailability.count({
        where: { id: windowId },
      }),
    ).resolves.toBe(1);
  });

  it('cascades availability and overrides when the teacher is deleted', async () => {
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });
    await postWindow(teacher.id, {
      weekday: 4,
      startTime: '09:00',
      endTime: '10:00',
    }).expect(201);
    await postOverride(teacher.id, {
      date: '2099-05-01',
      startTime: '09:00',
      endTime: '10:00',
      kind: 'UNAVAILABLE',
    }).expect(201);

    await harness.prisma.user.delete({ where: { id: teacher.id } });

    await expect(harness.prisma.teacherAvailability.count()).resolves.toBe(0);
    await expect(
      harness.prisma.teacherAvailabilityOverride.count(),
    ).resolves.toBe(0);
  });
});
