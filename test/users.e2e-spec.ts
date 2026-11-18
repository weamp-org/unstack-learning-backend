import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from './../src/prisma/prisma.service';
import { createTestApp } from './utils/create-test-app';

describe('Users (e2e)', () => {
  const me = {
    id: 'user-1',
    name: 'Test User',
    email: 'test@example.com',
    role: 'STUDENT',
  };

  const admin = {
    id: 'admin-1',
    name: 'Admin User',
    email: 'admin@example.com',
    role: 'ADMIN',
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
  };

  function appFor(authUserId?: string) {
    return createTestApp({
      authUserId,
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue(prismaMock),
    });
  }

  describe('GET /api/v1/users/me', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue(me);
      app = await appFor('user-1');
    });

    afterEach(async () => {
      await app.close();
    });

    it('returns the caller record', () => {
      return request(app.getHttpServer())
        .get('/api/v1/users/me')
        .expect(200)
        .expect(me);
    });
  });

  describe('GET /api/v1/users', () => {
    let app: INestApplication<App>;

    afterEach(async () => {
      await app.close();
    });

    it('returns the user list for admins', async () => {
      prismaMock.user.findUnique.mockResolvedValue(admin);
      prismaMock.user.findMany.mockResolvedValue([me, admin]);
      app = await appFor('admin-1');

      await request(app.getHttpServer())
        .get('/api/v1/users')
        .expect(200)
        .expect([me, admin]);
    });

    it('forbids non-admins through the real guard chain', async () => {
      prismaMock.user.findUnique.mockResolvedValue(me);
      app = await appFor('user-1');

      await request(app.getHttpServer()).get('/api/v1/users').expect(403);
    });
  });
});
