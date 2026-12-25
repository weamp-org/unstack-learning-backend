import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from './../src/prisma/prisma.service';
import { createTestApp } from './utils/create-test-app';

describe('Subjects (e2e)', () => {
  let app: INestApplication<App>;

  const subjects = [
    {
      id: 'cuid1',
      name: 'Mathematics',
      slug: 'mathematics',
      description: null,
      isActive: true,
    },
  ];

  const prismaMock = {
    subject: {
      findMany: jest.fn().mockResolvedValue(subjects),
      findUnique: jest.fn().mockResolvedValue(subjects[0]),
    },
    user: {
      findUnique: jest.fn(),
    },
    subjectWish: {
      upsert: jest.fn(),
      findMany: jest.fn(),
    },
  };

  function appWithOverrides(authUserId?: string) {
    return createTestApp({
      authUserId,
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue(prismaMock),
    });
  }

  beforeEach(async () => {
    app = await appWithOverrides();
  });

  it('GET /api/v1/subjects is public', () => {
    return request(app.getHttpServer())
      .get('/api/v1/subjects')
      .expect(200)
      .expect(subjects);
  });

  it('GET /api/v1/subjects ignores includeInactive for anonymous callers', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/subjects?includeInactive=true')
      .expect(200)
      .expect(subjects);
    expect(prismaMock.subject.findMany).toHaveBeenLastCalledWith({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  });
  it('GET /api/v1/subjects/:id is public', () => {
    return request(app.getHttpServer())
      .get('/api/v1/subjects/cuid1')
      .expect(200)
      .expect(subjects[0]);
  });

  it('GET /api/v1/subjects honors includeInactive for admins', async () => {
    const all = [
      ...subjects,
      {
        id: 'cuid2',
        name: 'Physics',
        slug: 'physics',
        description: null,
        isActive: false,
      },
    ];
    prismaMock.subject.findMany.mockResolvedValueOnce(all);
    prismaMock.user.findUnique.mockResolvedValueOnce({
      role: 'ADMIN',
      clerkSyncedAt: new Date(),
    });
    const authed = await appWithOverrides('admin-1');
    try {
      await request(authed.getHttpServer())
        .get('/api/v1/subjects?includeInactive=true')
        .expect(200)
        .expect(all);
      expect(prismaMock.subject.findMany).toHaveBeenLastCalledWith({
        where: undefined,
        orderBy: { name: 'asc' },
      });
    } finally {
      await authed.close();
    }
  });

  it('POST /api/v1/subjects/wishes records demand from a signed-in learner', async () => {
    const wish = {
      id: 'w-1',
      learnerId: 'learner-1',
      name: 'Further Mathematics',
      normalizedName: 'further mathematics',
    };
    prismaMock.user.findUnique.mockResolvedValue({
      role: 'STUDENT',
      clerkSyncedAt: new Date(),
    });
    prismaMock.subjectWish.upsert.mockResolvedValue(wish);
    const authed = await appWithOverrides('learner-1');
    try {
      await request(authed.getHttpServer())
        .post('/api/v1/subjects/wishes')
        .send({ name: '  Further   Mathematics ' })
        .expect(201)
        .expect(wish);
      expect(prismaMock.subjectWish.upsert).toHaveBeenCalledWith({
        where: {
          learnerId_normalizedName: {
            learnerId: 'learner-1',
            normalizedName: 'further mathematics',
          },
        },
        create: {
          learnerId: 'learner-1',
          name: 'Further Mathematics',
          normalizedName: 'further mathematics',
        },
        update: {},
      });
    } finally {
      await authed.close();
    }
  });

  it('POST /api/v1/subjects/wishes rejects blank names', async () => {
    prismaMock.subjectWish.upsert.mockClear();
    prismaMock.user.findUnique.mockResolvedValue({
      role: 'STUDENT',
      clerkSyncedAt: new Date(),
    });
    const authed = await appWithOverrides('learner-1');
    try {
      await request(authed.getHttpServer())
        .post('/api/v1/subjects/wishes')
        .send({ name: '   ' })
        .expect(400);
      expect(prismaMock.subjectWish.upsert).not.toHaveBeenCalled();
    } finally {
      await authed.close();
    }
  });

  it('POST /api/v1/subjects/wishes rejects subjects already in the catalog', async () => {
    prismaMock.subjectWish.upsert.mockClear();
    prismaMock.user.findUnique.mockResolvedValue({
      role: 'STUDENT',
      clerkSyncedAt: new Date(),
    });
    const authed = await appWithOverrides('learner-1');
    try {
      const res = await request(authed.getHttpServer())
        .post('/api/v1/subjects/wishes')
        .send({ name: ' mathematics ' })
        .expect(409);
      const body = res.body as { message?: string };
      expect(body.message).toContain('already available');
      expect(prismaMock.subjectWish.upsert).not.toHaveBeenCalled();
    } finally {
      await authed.close();
    }
  });

  it('GET /api/v1/subjects/wishes is admin-only', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      role: 'STUDENT',
      clerkSyncedAt: new Date(),
    });
    const learner = await appWithOverrides('learner-1');
    try {
      await request(learner.getHttpServer())
        .get('/api/v1/subjects/wishes')
        .expect(403);
    } finally {
      await learner.close();
    }

    prismaMock.user.findUnique.mockResolvedValue({
      role: 'ADMIN',
      clerkSyncedAt: new Date(),
    });
    prismaMock.subjectWish.findMany.mockResolvedValue([
      {
        name: 'Mathematics',
        normalizedName: 'mathematics',
        createdAt: new Date('2026-03-04T00:00:00.000Z'),
      },
      {
        name: 'Economics',
        normalizedName: 'economics',
        createdAt: new Date('2026-03-02T00:00:00.000Z'),
      },
    ]);
    const admin = await appWithOverrides('admin-1');
    try {
      await request(admin.getHttpServer())
        .get('/api/v1/subjects/wishes')
        .expect(200)
        .expect([
          {
            name: 'Economics',
            count: 1,
            latestAt: '2026-03-02T00:00:00.000Z',
          },
        ]);
    } finally {
      await admin.close();
    }
  });

  it('POST /api/v1/subjects requires authentication', async () => {
    const guarded = await createTestApp({
      denyAuth: true,
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue(prismaMock),
    });
    try {
      await request(guarded.getHttpServer())
        .post('/api/v1/subjects')
        .send({ name: 'Physics' })
        .expect(401);
    } finally {
      await guarded.close();
    }
  });

  afterEach(async () => {
    await app.close();
  });
});
