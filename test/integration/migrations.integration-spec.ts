import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { connectVerifiedPrisma } from './db/guard.js';
import { runPrismaCli } from './db/prisma-cli.js';
import {
  assertSafeIntegrationTarget,
  resolveIntegrationDatabaseUrl,
} from './env.js';

/**
 * Database-level verification that the migration history is complete,
 * reproducible and idempotent. Uses the real Prisma CLI (with the validated
 * integration URL passed explicitly) rather than assuming global setup did it.
 */
describe('Migrations (integration)', () => {
  let prisma: PrismaClient;
  let connectionUrl: string;

  beforeAll(async () => {
    const target = assertSafeIntegrationTarget(resolveIntegrationDatabaseUrl());
    connectionUrl = target.connectionString;
    prisma = await connectVerifiedPrisma(connectionUrl);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  function migrationNamesOnDisk(): string[] {
    return readdirSync(resolve(process.cwd(), 'prisma/migrations'), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  }

  it('has applied every migration on disk exactly once', async () => {
    const disk = migrationNamesOnDisk();
    expect(disk.length).toBeGreaterThan(0);

    const applied = await prisma.$queryRaw<
      {
        migration_name: string;
        finished_at: Date | null;
        rolled_back_at: Date | null;
      }[]
    >`
      SELECT migration_name, finished_at, rolled_back_at
      FROM "_prisma_migrations"
      ORDER BY migration_name
    `;

    expect(applied.map((row) => row.migration_name)).toEqual(disk);
    expect(applied.every((row) => row.finished_at !== null)).toBe(true);
    expect(applied.every((row) => row.rolled_back_at === null)).toBe(true);
  });

  it('re-deploying migrations is idempotent', async () => {
    const before = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM "_prisma_migrations"
    `;

    expect(() =>
      runPrismaCli(['migrate', 'deploy'], connectionUrl),
    ).not.toThrow();

    const after = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM "_prisma_migrations"
    `;
    expect(Number(after[0].count)).toBe(Number(before[0].count));
  });

  it('creates the expected enums and labels', async () => {
    const rows = await prisma.$queryRaw<{ name: string; labels: string[] }[]>`
      SELECT t.typname::text AS name,
             array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public'
      GROUP BY t.typname
      ORDER BY t.typname
    `;
    const enums = Object.fromEntries(rows.map((row) => [row.name, row.labels]));

    expect(enums).toMatchObject({
      UserRole: ['STUDENT', 'TEACHER', 'ADMIN'],
      HelpRequestStatus: ['OPEN', 'ACCEPTED', 'CLOSED'],
      HelpDecision: ['ACCEPTED', 'DECLINED'],
      MediaKind: ['IMAGE', 'AUDIO'],
      MediaStatus: ['PENDING', 'READY'],
      HelpSessionSource: ['MANUAL', 'GOOGLE'],
      NotificationType: [
        'REQUEST_CREATED',
        'REQUEST_ACCEPTED',
        'SESSION_UPDATED',
        'FEEDBACK_CREATED',
        'MESSAGE_CREATED',
      ],
      AvailabilityOverrideKind: ['AVAILABLE', 'UNAVAILABLE'],
    });
  });

  it('creates the uniqueness rules the application relies on', async () => {
    const rows = await prisma.$queryRaw<{ name: string }[]>`
      SELECT indexname::text AS name
      FROM pg_indexes
      WHERE schemaname = 'public'
      ORDER BY indexname
    `;
    const indexes = new Set(rows.map((row) => row.name));

    for (const name of [
      'User_email_key',
      'Subject_name_key',
      'Subject_slug_key',
      'HelpRequestDecision_requestId_teacherId_key',
      'HelpSession_requestId_key',
      'HelpFeedback_requestId_key',
      'MediaUpload_objectKey_key',
      'PushSubscription_endpoint_key',
      'Notification_recipientId_requestId_type_key',
    ]) {
      expect(indexes).toContain(name);
    }

    const compositePk = await prisma.$queryRaw<{ column: string }[]>`
      SELECT a.attname::text AS column
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
      WHERE c.relname = 'TeacherSubject' AND i.indisprimary
      ORDER BY array_position(i.indkey, a.attnum)
    `;
    expect(compositePk.map((row) => row.column)).toEqual([
      'teacherId',
      'subjectId',
    ]);
  });

  it('creates the foreign keys with their documented delete behaviour', async () => {
    const rows = await prisma.$queryRaw<{ name: string; action: string }[]>`
      SELECT conname::text AS name, confdeltype::text AS action
      FROM pg_constraint
      WHERE contype = 'f'
    `;
    const actions = Object.fromEntries(
      rows.map((row) => [row.name, row.action]),
    );

    // c = cascade, r = restrict, n = set null
    expect(actions).toMatchObject({
      HelpRequest_learnerId_fkey: 'c',
      HelpRequest_subjectId_fkey: 'r',
      HelpRequest_teacherId_fkey: 'n',
      HelpLink_requestId_fkey: 'c',
      HelpRequestDecision_requestId_fkey: 'c',
      HelpRequestDecision_teacherId_fkey: 'c',
      HelpSession_requestId_fkey: 'c',
      HelpFeedback_requestId_fkey: 'c',
      MediaUpload_ownerId_fkey: 'c',
      MediaUpload_requestId_fkey: 'c',
      Notification_recipientId_fkey: 'c',
      Notification_requestId_fkey: 'c',
      Notification_actorId_fkey: 'n',
      TeacherSubject_teacherId_fkey: 'c',
      TeacherSubject_subjectId_fkey: 'r',
      TeacherAvailability_teacherId_fkey: 'c',
      TeacherAvailabilityOverride_teacherId_fkey: 'c',
      PushSubscription_userId_fkey: 'c',
    });
  });
});
