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

  const teacher = {
    id: 'teacher-1',
    name: 'Teacher User',
    email: 'teacher@example.com',
    role: 'TEACHER',
    bio: null,
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
  };

  function mockCurrentUser(user: typeof me | typeof admin | typeof teacher) {
    prismaMock.user.findUnique.mockImplementation(
      (args: { omit?: { clerkSyncedAt?: boolean } }) =>
        Promise.resolve(
          args.omit?.clerkSyncedAt
            ? user
            : { ...user, clerkSyncedAt: new Date() },
        ),
    );
  }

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
      mockCurrentUser(me);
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

  describe('PATCH /api/v1/users/me/profile', () => {
    let app: INestApplication<App>;

    afterEach(async () => {
      await app.close();
    });

    it('stores the trimmed intro for a teacher', async () => {
      mockCurrentUser(teacher);
      const saved = { ...teacher, bio: 'I teach calculus.' };
      prismaMock.user.update.mockResolvedValue(saved);
      app = await appFor('teacher-1');

      await request(app.getHttpServer())
        .patch('/api/v1/users/me/profile')
        .send({ bio: '  I teach calculus.  ' })
        .expect(200)
        .expect(saved);
      expect(prismaMock.user.update).toHaveBeenCalledWith({
        where: { id: 'teacher-1' },
        data: { bio: 'I teach calculus.' },
        omit: { clerkSyncedAt: true },
      });
    });

    it('lets a student set their school', async () => {
      mockCurrentUser(me);
      const saved = { ...me, school: 'Achimota School' };
      prismaMock.user.update.mockResolvedValue(saved);
      app = await appFor('user-1');

      await request(app.getHttpServer())
        .patch('/api/v1/users/me/profile')
        .send({ school: '  Achimota School  ' })
        .expect(200)
        .expect(saved);
      expect(prismaMock.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { school: 'Achimota School' },
        omit: { clerkSyncedAt: true },
      });
    });

    it('rejects an intro over the length limit', async () => {
      mockCurrentUser(teacher);
      app = await appFor('teacher-1');

      await request(app.getHttpServer())
        .patch('/api/v1/users/me/profile')
        .send({ bio: 'x'.repeat(301) })
        .expect(400);
    });

    it('rejects a school over the length limit', async () => {
      mockCurrentUser(me);
      app = await appFor('user-1');

      await request(app.getHttpServer())
        .patch('/api/v1/users/me/profile')
        .send({ school: 'x'.repeat(101) })
        .expect(400);
    });
  });

  describe('GET /api/v1/users', () => {
    let app: INestApplication<App>;

    afterEach(async () => {
      await app.close();
    });

    it('returns the user list for admins', async () => {
      mockCurrentUser(admin);
      prismaMock.user.findMany.mockResolvedValue([me, admin]);
      app = await appFor('admin-1');

      await request(app.getHttpServer())
        .get('/api/v1/users')
        .expect(200)
        .expect([me, admin]);
    });

    it('forbids non-admins through the real guard chain', async () => {
      mockCurrentUser(me);
      app = await appFor('user-1');

      await request(app.getHttpServer()).get('/api/v1/users').expect(403);
    });
  });
});
