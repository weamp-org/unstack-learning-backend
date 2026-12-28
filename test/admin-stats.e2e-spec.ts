import request from 'supertest';

import { PrismaService } from './../src/prisma/prisma.service';
import { createTestApp } from './utils/create-test-app';

describe('AdminStats (e2e)', () => {
  const admin = { id: 'admin-1', role: 'ADMIN', clerkSyncedAt: new Date() };
  const student = { id: 'user-1', role: 'STUDENT', clerkSyncedAt: new Date() };

  const prismaMock = {
    user: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    helpRequest: { count: jest.fn(), findFirst: jest.fn(), groupBy: jest.fn() },
    helpSession: { count: jest.fn() },
    helpRequestDecision: { findMany: jest.fn(), groupBy: jest.fn() },
    helpFeedback: {
      count: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
      findMany: jest.fn(),
    },
    subject: { findMany: jest.fn() },
  };

  function appFor(authUserId?: string) {
    return createTestApp({
      authUserId,
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue(prismaMock),
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.helpRequest.count.mockResolvedValue(0);
    prismaMock.helpSession.count.mockResolvedValue(0);
    prismaMock.helpRequest.findFirst.mockResolvedValue(null);
    prismaMock.helpRequest.groupBy.mockResolvedValue([]);
    prismaMock.helpRequestDecision.findMany.mockResolvedValue([]);
    prismaMock.helpRequestDecision.groupBy.mockResolvedValue([]);
    prismaMock.helpFeedback.count.mockResolvedValue(0);
    prismaMock.helpFeedback.aggregate.mockResolvedValue({
      _avg: { rating: null },
    });
    prismaMock.helpFeedback.groupBy.mockResolvedValue([]);
    prismaMock.helpFeedback.findMany.mockResolvedValue([]);
    prismaMock.subject.findMany.mockResolvedValue([]);
    prismaMock.user.findMany.mockResolvedValue([]);
    prismaMock.user.count.mockResolvedValue(0);
  });

  it('returns stats for admins', async () => {
    prismaMock.user.findUnique.mockResolvedValue(admin);
    const app = await appFor('admin-1');
    try {
      const res = await request(app.getHttpServer())
        .get('/api/v1/admin/stats')
        .expect(200);
      expect(res.body).toMatchObject({
        overview: { total: 0, open: 0 },
        bySubject: [],
        byTeacher: [],
        feedback: { total: 0, coverage: null, averageRating: null },
        schools: {
          topSchools: [],
          learnersWithSchool: 0,
          learnersWithoutSchool: 0,
        },
      });
      expect(res.body).toHaveProperty('responsiveness');
    } finally {
      await app.close();
    }
  });

  it('forbids non-admins through the real guard chain', async () => {
    prismaMock.user.findUnique.mockResolvedValue(student);
    const app = await appFor('user-1');
    try {
      await request(app.getHttpServer()).get('/api/v1/admin/stats').expect(403);
    } finally {
      await app.close();
    }
  });
});
