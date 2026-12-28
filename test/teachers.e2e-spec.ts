import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from './../src/prisma/prisma.service';
import { createTestApp } from './utils/create-test-app';

describe('Teachers (e2e)', () => {
  const rows = [
    {
      teacherId: 'teacher-1',
      subjectId: 's-1',
      subject: { id: 's-1', name: 'Biology', slug: 'biology' },
    },
  ];

  const txMock = {
    teacherSubject: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn().mockResolvedValue(rows),
    },
    teacherAvailability: {
      deleteMany: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
    },
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
    },
    subject: {
      findMany: jest.fn(),
    },
    teacherSubject: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    teacherAvailability: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
    },
    teacherAvailabilityOverride: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
    },
    $transaction: jest.fn((callback: (tx: typeof txMock) => unknown) =>
      callback(txMock),
    ),
  };

  function appFor(authUserId?: string) {
    return createTestApp({
      authUserId,
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue(prismaMock),
    });
  }

  describe('as a teacher', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'TEACHER',
        clerkSyncedAt: new Date(),
      });
      app = await appFor('teacher-1');
    });

    afterEach(async () => {
      await app.close();
    });

    it('GET /api/v1/teachers/me/subjects returns the selection', async () => {
      prismaMock.teacherSubject.findMany.mockResolvedValue(rows);

      await request(app.getHttpServer())
        .get('/api/v1/teachers/me/subjects')
        .expect(200)
        .expect(rows);
    });

    it('PUT /api/v1/teachers/me/subjects replaces the selection', async () => {
      prismaMock.subject.findMany.mockResolvedValue([{ id: 's-1' }]);

      await request(app.getHttpServer())
        .put('/api/v1/teachers/me/subjects')
        .send({ subjectIds: ['s-1'] })
        .expect(200)
        .expect(rows);
    });

    it('PUT rejects unknown subject IDs', async () => {
      prismaMock.subject.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .put('/api/v1/teachers/me/subjects')
        .send({ subjectIds: ['nope'] })
        .expect(400);
    });

    it('GET /api/v1/teachers/me/availability returns the windows', async () => {
      const windows = [
        {
          id: 'w-1',
          teacherId: 'teacher-1',
          weekday: 1,
          startTime: '14:00',
          endTime: '18:00',
          timezone: 'Africa/Accra',
        },
      ];
      prismaMock.teacherAvailability.findMany.mockResolvedValue(windows);

      await request(app.getHttpServer())
        .get('/api/v1/teachers/me/availability')
        .expect(200)
        .expect(windows);
    });

    it('POST /api/v1/teachers/me/availability adds a window', async () => {
      const created = {
        id: 'w-1',
        teacherId: 'teacher-1',
        weekday: 1,
        startTime: '14:00',
        endTime: '18:00',
        timezone: 'Africa/Accra',
      };
      prismaMock.teacherAvailability.findMany.mockResolvedValue([]);
      prismaMock.teacherAvailability.create.mockResolvedValue(created);

      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/availability')
        .send({ weekday: 1, startTime: '14:00', endTime: '18:00' })
        .expect(201)
        .expect(created);
    });

    it('POST rejects overlapping windows', async () => {
      prismaMock.teacherAvailability.findMany.mockResolvedValue([
        { startTime: '16:00', endTime: '20:00' },
      ]);

      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/availability')
        .send({ weekday: 1, startTime: '14:00', endTime: '18:00' })
        .expect(409);
    });

    it('POST rejects impossible clock values through DTO validation', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/availability')
        .send({ weekday: 1, startTime: '99:99', endTime: '18:00' })
        .expect(400);
    });

    it('POST rejects out-of-range clock values through DTO validation', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/availability')
        .send({ weekday: 1, startTime: '10:00', endTime: '24:00' })
        .expect(400);
    });

    it('POST accepts the valid clock boundaries', async () => {
      const created = {
        id: 'w-1',
        teacherId: 'teacher-1',
        weekday: 1,
        startTime: '00:00',
        endTime: '23:59',
        timezone: 'Africa/Accra',
      };
      prismaMock.teacherAvailability.findMany.mockResolvedValue([]);
      prismaMock.teacherAvailability.create.mockResolvedValue(created);

      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/availability')
        .send({ weekday: 1, startTime: '00:00', endTime: '23:59' })
        .expect(201)
        .expect(created);
    });

    it('POST rejects a window that starts and ends at the same time', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/availability')
        .send({ weekday: 1, startTime: '14:00', endTime: '14:00' })
        .expect(400);
    });

    it('PUT /api/v1/teachers/me/availability replaces the schedule atomically', async () => {
      const saved = [
        {
          id: 'w-1',
          teacherId: 'teacher-1',
          weekday: 1,
          startTime: '14:00',
          endTime: '18:00',
          timezone: 'Africa/Accra',
        },
      ];
      txMock.teacherAvailability.deleteMany.mockResolvedValue({ count: 1 });
      txMock.teacherAvailability.create.mockResolvedValue(saved[0]);
      txMock.teacherAvailability.findMany.mockResolvedValue(saved);

      await request(app.getHttpServer())
        .put('/api/v1/teachers/me/availability')
        .send({
          windows: [{ weekday: 1, startTime: '14:00', endTime: '18:00' }],
        })
        .expect(200)
        .expect(saved);
      expect(txMock.teacherAvailability.deleteMany).toHaveBeenCalledWith({
        where: { teacherId: 'teacher-1' },
      });
      expect(txMock.teacherAvailability.create).toHaveBeenCalledWith({
        data: {
          teacherId: 'teacher-1',
          weekday: 1,
          startTime: '14:00',
          endTime: '18:00',
          timezone: 'Africa/Accra',
        },
      });
    });

    it('PUT rejects overlapping windows without touching the schedule', async () => {
      txMock.teacherAvailability.deleteMany.mockClear();

      await request(app.getHttpServer())
        .put('/api/v1/teachers/me/availability')
        .send({
          windows: [
            { weekday: 1, startTime: '14:00', endTime: '18:00' },
            { weekday: 1, startTime: '17:00', endTime: '20:00' },
          ],
        })
        .expect(409);
      expect(txMock.teacherAvailability.deleteMany).not.toHaveBeenCalled();
    });

    it('PUT rejects an invalid window without touching the schedule', async () => {
      txMock.teacherAvailability.deleteMany.mockClear();

      await request(app.getHttpServer())
        .put('/api/v1/teachers/me/availability')
        .send({
          windows: [{ weekday: 1, startTime: '18:00', endTime: '14:00' }],
        })
        .expect(400);
      expect(txMock.teacherAvailability.deleteMany).not.toHaveBeenCalled();
    });

    it('PUT with an empty list clears the schedule', async () => {
      txMock.teacherAvailability.deleteMany.mockClear();
      txMock.teacherAvailability.create.mockClear();
      txMock.teacherAvailability.deleteMany.mockResolvedValue({ count: 2 });
      txMock.teacherAvailability.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .put('/api/v1/teachers/me/availability')
        .send({ windows: [] })
        .expect(200)
        .expect([]);
      expect(txMock.teacherAvailability.deleteMany).toHaveBeenCalled();
      expect(txMock.teacherAvailability.create).not.toHaveBeenCalled();
    });

    it('DELETE /api/v1/teachers/me/availability/:id removes a window', async () => {
      const window = { id: 'w-1', teacherId: 'teacher-1' };
      prismaMock.teacherAvailability.findFirst.mockResolvedValue(window);
      prismaMock.teacherAvailability.delete.mockResolvedValue(window);

      await request(app.getHttpServer())
        .delete('/api/v1/teachers/me/availability/w-1')
        .expect(200)
        .expect(window);
    });

    it('GET /api/v1/teachers/me/overrides returns upcoming overrides', async () => {
      const overrides = [
        {
          id: 'o-1',
          teacherId: 'teacher-1',
          date: '2099-01-01',
          startTime: '14:00',
          endTime: '18:00',
          timezone: 'Africa/Accra',
          kind: 'UNAVAILABLE',
        },
      ];
      prismaMock.teacherAvailabilityOverride.deleteMany.mockResolvedValue({
        count: 0,
      });
      prismaMock.teacherAvailabilityOverride.findMany.mockResolvedValue(
        overrides,
      );

      await request(app.getHttpServer())
        .get('/api/v1/teachers/me/overrides')
        .expect(200)
        .expect(overrides);
    });

    it('POST /api/v1/teachers/me/overrides adds an override', async () => {
      const created = {
        id: 'o-1',
        teacherId: 'teacher-1',
        date: '2099-01-01',
        startTime: '14:00',
        endTime: '18:00',
        timezone: 'Africa/Accra',
        kind: 'UNAVAILABLE',
      };
      prismaMock.teacherAvailabilityOverride.deleteMany.mockResolvedValue({
        count: 0,
      });
      prismaMock.teacherAvailabilityOverride.findMany.mockResolvedValue([]);
      prismaMock.teacherAvailabilityOverride.create.mockResolvedValue(created);

      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/overrides')
        .send({
          date: '2099-01-01',
          startTime: '14:00',
          endTime: '18:00',
          kind: 'UNAVAILABLE',
        })
        .expect(201)
        .expect(created);
    });

    it('POST overrides rejects past dates', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/overrides')
        .send({
          date: '2000-01-01',
          startTime: '14:00',
          endTime: '18:00',
          kind: 'AVAILABLE',
        })
        .expect(400);
    });

    it('POST overrides rejects same-date overlaps', async () => {
      prismaMock.teacherAvailabilityOverride.deleteMany.mockResolvedValue({
        count: 0,
      });
      prismaMock.teacherAvailabilityOverride.findMany.mockResolvedValue([
        { startTime: '16:00', endTime: '20:00', kind: 'AVAILABLE' },
      ]);

      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/overrides')
        .send({
          date: '2099-01-01',
          startTime: '14:00',
          endTime: '18:00',
          kind: 'UNAVAILABLE',
        })
        .expect(409);
    });

    it('POST overrides rejects impossible clock values', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/overrides')
        .send({
          date: '2099-01-01',
          startTime: '25:00',
          endTime: '26:00',
          kind: 'AVAILABLE',
        })
        .expect(400);
    });

    it('POST overrides rejects a window that starts and ends at the same time', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/overrides')
        .send({
          date: '2099-01-01',
          startTime: '14:00',
          endTime: '14:00',
          kind: 'AVAILABLE',
        })
        .expect(400);
    });

    it('DELETE /api/v1/teachers/me/overrides/:id removes an override', async () => {
      const override = { id: 'o-1', teacherId: 'teacher-1' };
      prismaMock.teacherAvailabilityOverride.findFirst.mockResolvedValue(
        override,
      );
      prismaMock.teacherAvailabilityOverride.delete.mockResolvedValue(override);

      await request(app.getHttpServer())
        .delete('/api/v1/teachers/me/overrides/o-1')
        .expect(200)
        .expect(override);
    });
  });

  describe('as a student', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        role: 'STUDENT',
        clerkSyncedAt: new Date(),
      });
      app = await appFor('student-1');
    });

    afterEach(async () => {
      await app.close();
    });

    it('PUT /api/v1/teachers/me/subjects is forbidden', async () => {
      await request(app.getHttpServer())
        .put('/api/v1/teachers/me/subjects')
        .send({ subjectIds: [] })
        .expect(403);
    });

    it('POST /api/v1/teachers/me/availability is forbidden', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/availability')
        .send({ weekday: 1, startTime: '14:00', endTime: '18:00' })
        .expect(403);
    });

    it('POST /api/v1/teachers/me/overrides is forbidden', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/teachers/me/overrides')
        .send({
          date: '2099-01-01',
          startTime: '14:00',
          endTime: '18:00',
          kind: 'UNAVAILABLE',
        })
        .expect(403);
    });
  });
});
