import request from 'supertest';

import {
  createRequest,
  createSubject,
  createUser,
  linkTeacher,
} from './fixtures.js';
import { useIntegrationHarness } from './harness.js';
import { responseBody } from './http.js';

interface Seed {
  learnerId: string;
  subjectId: string;
  requestId: string;
  teacherIds: string[];
}

/**
 * Real PostgreSQL concurrency: competing PATCH /requests/:id/accept requests
 * are dispatched together (not serialized) and run in separate Prisma
 * transactions against the same database.
 */
describe('Concurrent request acceptance (integration)', () => {
  const harness = useIntegrationHarness();

  async function seed(teacherCount: number): Promise<Seed> {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const teacherIds: string[] = [];
    for (let i = 0; i < teacherCount; i += 1) {
      const teacher = await createUser(harness.prisma, { role: 'TEACHER' });
      await linkTeacher(harness.prisma, teacher.id, subject.id);
      teacherIds.push(teacher.id);
    }
    const helpRequest = await createRequest(harness.prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
    });
    return {
      learnerId: learner.id,
      subjectId: subject.id,
      requestId: helpRequest.id,
      teacherIds,
    };
  }

  function accept(requestId: string, teacherId: string) {
    return request(harness.app.getHttpServer())
      .patch(`/api/v1/requests/${requestId}/accept`)
      .set('x-test-user', teacherId)
      .send({});
  }

  it('lets exactly one of five competing teachers win', async () => {
    const seedData = await seed(5);

    const responses = await Promise.all(
      seedData.teacherIds.map((teacherId) =>
        accept(seedData.requestId, teacherId),
      ),
    );
    const statuses = responses.map((response) => response.status);

    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(4);

    const winner = responses.find((response) => response.status === 200);
    expect(winner).toBeDefined();
    if (!winner) {
      throw new Error('expected exactly one successful acceptance');
    }
    const winningTeacherId = responseBody<{ teacherId: string }>(
      winner,
    ).teacherId;
    expect(seedData.teacherIds).toContain(winningTeacherId);

    const stored = await harness.prisma.helpRequest.findUniqueOrThrow({
      where: { id: seedData.requestId },
    });
    expect(stored.status).toBe('ACCEPTED');
    expect(stored.teacherId).toBe(winningTeacherId);

    const sessions = await harness.prisma.helpSession.findMany({
      where: { requestId: seedData.requestId },
    });
    expect(sessions).toHaveLength(1);

    const acceptedDecisions = await harness.prisma.helpRequestDecision.findMany(
      {
        where: {
          requestId: seedData.requestId,
          decision: 'ACCEPTED',
        },
      },
    );
    expect(acceptedDecisions).toHaveLength(1);
    expect(acceptedDecisions[0].teacherId).toBe(winningTeacherId);

    // No partial rows from the losers: exactly one decision total, and the
    // learner was told exactly once.
    await expect(
      harness.prisma.helpRequestDecision.count({
        where: { requestId: seedData.requestId },
      }),
    ).resolves.toBe(1);
    await expect(
      harness.prisma.notification.count({
        where: {
          requestId: seedData.requestId,
          type: 'REQUEST_ACCEPTED',
        },
      }),
    ).resolves.toBe(1);
  });

  it('still rejects a second, later acceptance', async () => {
    const seedData = await seed(2);
    const [first, second] = seedData.teacherIds;

    await accept(seedData.requestId, first).expect(200);
    await accept(seedData.requestId, second).expect(409);

    const stored = await harness.prisma.helpRequest.findUniqueOrThrow({
      where: { id: seedData.requestId },
    });
    expect(stored.teacherId).toBe(first);
  });
});
