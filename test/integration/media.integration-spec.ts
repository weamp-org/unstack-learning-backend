import request from 'supertest';

import { createSubject, createUser } from './fixtures.js';
import { useIntegrationHarness } from './harness.js';
import { responseBody } from './http.js';

const JPEG_PREFIX = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEBM_PREFIX = Buffer.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03, 0x04,
]);

describe('Media persistence (integration)', () => {
  const harness = useIntegrationHarness();

  function postUpload(ownerId: string, body: Record<string, unknown>) {
    return request(harness.app.getHttpServer())
      .post('/api/v1/media/uploads')
      .set('x-test-user', ownerId)
      .send(body);
  }

  async function createReadyImage(ownerId: string) {
    const response = await postUpload(ownerId, {
      kind: 'IMAGE',
      contentType: 'image/jpeg',
      byteSize: JPEG_PREFIX.length,
    }).expect(201);
    const uploadId = responseBody<{ id: string }>(response).id;
    const row = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: uploadId },
    });
    harness.ctx.storage.put(row.objectKey, JPEG_PREFIX, 'image/jpeg');
    await request(harness.app.getHttpServer())
      .post(`/api/v1/media/uploads/${row.id}/complete`)
      .set('x-test-user', ownerId)
      .expect(201);
    return harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: row.id },
    });
  }

  async function createReadyAudio(ownerId: string) {
    const response = await postUpload(ownerId, {
      kind: 'AUDIO',
      contentType: 'audio/webm',
      byteSize: WEBM_PREFIX.length,
      durationSeconds: 5,
    }).expect(201);
    const uploadId = responseBody<{ id: string }>(response).id;
    const row = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: uploadId },
    });
    harness.ctx.storage.put(row.objectKey, WEBM_PREFIX, 'audio/webm');
    await request(harness.app.getHttpServer())
      .post(`/api/v1/media/uploads/${row.id}/complete`)
      .set('x-test-user', ownerId)
      .expect(201);
    return harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: row.id },
    });
  }

  it('persists a pending upload owned by the caller', async () => {
    const owner = await createUser(harness.prisma);

    const response = await postUpload(owner.id, {
      kind: 'IMAGE',
      contentType: 'image/jpeg',
      byteSize: 4,
    }).expect(201);

    const body = responseBody<{ id: string; uploadUrl: string }>(response);
    expect(body.uploadUrl).toContain('https://storage.test/put/');
    const row = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: body.id },
    });
    expect(row).toMatchObject({
      ownerId: owner.id,
      requestId: null,
      kind: 'IMAGE',
      contentType: 'image/jpeg',
      byteSize: 4,
      status: 'PENDING',
      completedAt: null,
    });
    expect(row.objectKey.startsWith(`staging/${owner.id}/`)).toBe(true);
  });

  it('transitions to READY once and is idempotent', async () => {
    const owner = await createUser(harness.prisma);
    const upload = await createReadyImage(owner.id);

    expect(upload.status).toBe('READY');
    expect(upload.completedAt).not.toBeNull();
    const completedAt = upload.completedAt;

    await request(harness.app.getHttpServer())
      .post(`/api/v1/media/uploads/${upload.id}/complete`)
      .set('x-test-user', owner.id)
      .expect(201);

    const stored = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: upload.id },
    });
    expect(stored.status).toBe('READY');
    expect(stored.completedAt?.toISOString()).toBe(completedAt?.toISOString());
  });

  it("refuses to complete another owner's upload", async () => {
    const owner = await createUser(harness.prisma);
    const intruder = await createUser(harness.prisma);
    const response = await postUpload(owner.id, {
      kind: 'IMAGE',
      contentType: 'image/jpeg',
      byteSize: 4,
    }).expect(201);
    const uploadId = responseBody<{ id: string }>(response).id;

    await request(harness.app.getHttpServer())
      .post(`/api/v1/media/uploads/${uploadId}/complete`)
      .set('x-test-user', intruder.id)
      .expect(404);

    const stored = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: uploadId },
    });
    expect(stored.status).toBe('PENDING');
  });

  it('attaches media to a request, moves the object key, and cascades on delete', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const upload = await createReadyImage(learner.id);

    const created = await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({
        subjectId: subject.id,
        topic: 'With a screenshot',
        details: 'See the image',
        mediaIds: [upload.id],
      })
      .expect(201);

    const attached = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: upload.id },
    });
    const createdBody = responseBody<{ id: string }>(created);
    const destination = `requests/${upload.id}.jpg`;
    expect(attached.requestId).toBe(createdBody.id);
    expect(attached.objectKey).toBe(destination);
    expect(harness.ctx.storage.has(destination)).toBe(true);
    expect(harness.ctx.storage.has(upload.objectKey)).toBe(false);

    await harness.prisma.helpRequest.delete({
      where: { id: createdBody.id },
    });
    await expect(
      harness.prisma.mediaUpload.count({ where: { id: upload.id } }),
    ).resolves.toBe(0);
  });

  it('rejects reusing an attached upload without creating a second request', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const upload = await createReadyImage(learner.id);

    const first = await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({
        subjectId: subject.id,
        topic: 'First',
        details: 'First use',
        mediaIds: [upload.id],
      })
      .expect(201);

    await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({
        subjectId: subject.id,
        topic: 'Second',
        details: 'Second use',
        mediaIds: [upload.id],
      })
      .expect(400);

    await expect(harness.prisma.helpRequest.count()).resolves.toBe(1);
    const stored = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: upload.id },
    });
    expect(stored.requestId).toBe(responseBody<{ id: string }>(first).id);
  });

  it("rejects attaching another user's upload", async () => {
    const owner = await createUser(harness.prisma);
    const other = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const upload = await createReadyImage(owner.id);

    await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', other.id)
      .send({
        subjectId: subject.id,
        topic: 'Stolen',
        details: 'Not mine',
        mediaIds: [upload.id],
      })
      .expect(400);

    await expect(harness.prisma.helpRequest.count()).resolves.toBe(0);
    const stored = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: upload.id },
    });
    expect(stored.requestId).toBeNull();
    expect(stored.ownerId).toBe(owner.id);
  });

  it('enforces the audio-per-request limit against persisted rows', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const uploads = [
      await createReadyAudio(learner.id),
      await createReadyAudio(learner.id),
      await createReadyAudio(learner.id),
    ];

    await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({
        subjectId: subject.id,
        topic: 'Three voice notes',
        details: 'Summary',
        mediaIds: uploads.map((upload) => upload.id),
      })
      .expect(400);

    await expect(harness.prisma.helpRequest.count()).resolves.toBe(0);
  });

  it('rolls back the request and the copied object when the media write fails', async () => {
    const learner = await createUser(harness.prisma);
    const subject = await createSubject(harness.prisma);
    const upload = await createReadyImage(learner.id);

    // A real database collision: another row already owns the destination key
    // the attach transaction will write. This forces the transaction to fail
    // after copyIntoRequests, exercising the compensating delete.
    await harness.prisma.mediaUpload.create({
      data: {
        ownerId: learner.id,
        kind: 'IMAGE',
        objectKey: `requests/${upload.id}.jpg`,
        contentType: 'image/jpeg',
        byteSize: 4,
        status: 'PENDING',
      },
    });

    await request(harness.app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-user', learner.id)
      .send({
        subjectId: subject.id,
        topic: 'Collision',
        details: 'This write must fail',
        mediaIds: [upload.id],
      })
      .expect(409);

    await expect(harness.prisma.helpRequest.count()).resolves.toBe(0);

    const stored = await harness.prisma.mediaUpload.findUniqueOrThrow({
      where: { id: upload.id },
    });
    expect(stored.requestId).toBeNull();
    expect(stored.objectKey).toBe(upload.objectKey);
    expect(stored.status).toBe('READY');

    // The copied destination was removed and the staging object was left in
    // place for cleanup, matching copyIntoRequests/rollbackCopies.
    expect(harness.ctx.storage.has(`requests/${upload.id}.jpg`)).toBe(false);
    expect(harness.ctx.storage.has(upload.objectKey)).toBe(true);
  });
});
