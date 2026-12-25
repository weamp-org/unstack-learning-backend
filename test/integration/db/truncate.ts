import type { PrismaClient } from '../../../src/generated/prisma/client.js';

/**
 * Empties every application table between tests while keeping the schema and
 * the migration history. Safe only because the caller has already verified the
 * target database (global setup + guard in setup-env.ts).
 */
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<{ name: string }[]>`
    SELECT tablename::text AS name
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `;
  if (tables.length === 0) return;
  const list = tables.map((table) => `"${table.name}"`).join(', ');
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`,
  );
}
