import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '../../src/generated/prisma/client.js';

type UserRole = 'STUDENT' | 'TEACHER' | 'ADMIN';
type HelpRequestStatus = 'OPEN' | 'ACCEPTED' | 'CLOSED';

export async function createUser(
  prisma: PrismaClient,
  overrides: {
    id?: string;
    role?: UserRole;
    name?: string;
    email?: string;
  } = {},
) {
  const id = overrides.id ?? `test_${randomUUID()}`;
  return prisma.user.create({
    data: {
      id,
      name: overrides.name ?? 'Test User',
      email: overrides.email ?? `${id}@example.test`,
      role: overrides.role ?? 'STUDENT',
      clerkSyncedAt: new Date(),
    },
  });
}

export async function createSubject(
  prisma: PrismaClient,
  overrides: { name?: string; slug?: string; isActive?: boolean } = {},
) {
  const suffix = randomUUID().slice(0, 8);
  return prisma.subject.create({
    data: {
      name: overrides.name ?? `Subject ${suffix}`,
      slug: overrides.slug ?? `subject-${suffix}`,
      isActive: overrides.isActive ?? true,
    },
  });
}

export async function linkTeacher(
  prisma: PrismaClient,
  teacherId: string,
  subjectId: string,
) {
  return prisma.teacherSubject.create({
    data: { teacherId, subjectId },
  });
}

export async function createRequest(
  prisma: PrismaClient,
  data: {
    learnerId: string;
    subjectId: string;
    topic?: string;
    details?: string | null;
    status?: HelpRequestStatus;
    teacherId?: string | null;
    createdAt?: Date;
  },
) {
  return prisma.helpRequest.create({
    data: {
      learnerId: data.learnerId,
      subjectId: data.subjectId,
      topic: data.topic ?? 'Integration test request',
      details:
        data.details === undefined
          ? 'Stuck on integration tests'
          : data.details,
      status: data.status ?? 'OPEN',
      teacherId: data.teacherId ?? null,
      createdAt: data.createdAt,
    },
  });
}
