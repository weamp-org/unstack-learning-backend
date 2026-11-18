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
    prismaMock.user.findUnique.mockResolvedValueOnce({ role: 'ADMIN' });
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
