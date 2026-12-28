import request from 'supertest';

import { createRequest, createSubject, createUser } from './fixtures.js';
import { useIntegrationHarness } from './harness.js';
import { responseBody } from './http.js';

describe('Feedback persistence (integration)', () => {
  const harness = useIntegrationHarness();

  async function acceptedRequest() {
    const learner = await createUser(harness.prisma);
    const teacher = await createUser(harness.prisma, { role: 'TEACHER' });
    const subject = await createSubject(harness.prisma);
    const helpRequest = await createRequest(harness.prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
      status: 'ACCEPTED',
      teacherId: teacher.id,
    });
    return { learner, teacher, subject, helpRequest };
  }

  function giveFeedback(requestId: string, userId: string, body: object) {
    return request(harness.app.getHttpServer())
      .post(`/api/v1/requests/${requestId}/feedback`)
      .set('x-test-user', userId)
      .send(body);
  }

  it('persists feedback for an accepted request', async () => {
    const { learner, helpRequest } = await acceptedRequest();

    const response = await giveFeedback(helpRequest.id, learner.id, {
      rating: 5,
      comment: 'Very helpful',
    }).expect(201);

    const stored = await harness.prisma.helpFeedback.findUniqueOrThrow({
      where: { requestId: helpRequest.id },
    });
    expect(stored.id).toBe(responseBody<{ id: string }>(response).id);
    expect(stored).toMatchObject({
      requestId: helpRequest.id,
      rating: 5,
      comment: 'Very helpful',
    });
  });

  it('updates the existing row instead of creating a second one', async () => {
    const { learner, helpRequest } = await acceptedRequest();

    const first = await giveFeedback(helpRequest.id, learner.id, {
      rating: 3,
      comment: 'Okay',
    }).expect(201);
    const firstRow = await harness.prisma.helpFeedback.findUniqueOrThrow({
      where: { requestId: helpRequest.id },
    });

    const second = await giveFeedback(helpRequest.id, learner.id, {
      rating: 4,
      comment: null,
    }).expect(201);

    expect(responseBody<{ id: string }>(second).id).toBe(
      responseBody<{ id: string }>(first).id,
    );
    const stored = await harness.prisma.helpFeedback.findUniqueOrThrow({
      where: { requestId: helpRequest.id },
    });
    expect(stored.id).toBe(firstRow.id);
    expect(stored.rating).toBe(4);
    expect(stored.comment).toBeNull();
    expect(stored.createdAt.toISOString()).toBe(
      firstRow.createdAt.toISOString(),
    );
    await expect(harness.prisma.helpFeedback.count()).resolves.toBe(1);
  });

  it('rejects feedback while the request is still open', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const helpRequest = await createRequest(harness.prisma, {
      learnerId: learner.id,
      subjectId: subject.id,
      status: 'OPEN',
    });

    await giveFeedback(helpRequest.id, learner.id, { rating: 5 }).expect(400);
    await expect(harness.prisma.helpFeedback.count()).resolves.toBe(0);
  });

  it('rejects feedback from a learner who does not own the request', async () => {
    const { helpRequest } = await acceptedRequest();
    const otherLearner = await createUser(harness.prisma);

    await giveFeedback(helpRequest.id, otherLearner.id, {
      rating: 5,
    }).expect(404);

    await expect(harness.prisma.helpFeedback.count()).resolves.toBe(0);
  });

  it('cascades feedback when the request is deleted', async () => {
    const { learner, helpRequest } = await acceptedRequest();
    await giveFeedback(helpRequest.id, learner.id, { rating: 5 }).expect(201);

    await harness.prisma.helpRequest.delete({
      where: { id: helpRequest.id },
    });
    await expect(harness.prisma.helpFeedback.count()).resolves.toBe(0);
  });
});
