import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../../../src/generated/prisma/client.js';
import {
  assertSafeIntegrationTarget,
  EXPECTED_DATABASE_MARKER,
  EXPECTED_DATABASE_NAME,
  MAINTENANCE_DATABASE_NAME,
  type IntegrationTarget,
} from '../env.js';

/**
 * A real Prisma client bound to an explicit connection string. It is never
 * built from `DATABASE_URL`: callers pass the already-validated integration
 * URL, so an ambient development/production string cannot reach it.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
}

export async function readCurrentDatabase(
  prisma: PrismaClient,
): Promise<string> {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    SELECT current_database()::text AS name
  `;
  return rows[0]?.name ?? '';
}

export async function readDatabaseMarker(
  prisma: PrismaClient,
): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ marker: string | null }[]>`
    SELECT shobj_description(oid, 'pg_database')::text AS marker
    FROM pg_database
    WHERE datname = current_database()
  `;
  return rows[0]?.marker ?? null;
}

export async function assertConnectedDatabase(
  prisma: PrismaClient,
  target: IntegrationTarget,
): Promise<void> {
  const actual = await readCurrentDatabase(prisma);
  if (actual !== target.databaseName) {
    throw new Error(
      `Connected database is "${actual}", expected "${target.databaseName}"; refusing to continue.`,
    );
  }
  if (actual !== EXPECTED_DATABASE_NAME) {
    throw new Error(
      `Connected database "${actual}" is not the integration database; refusing to continue.`,
    );
  }
}

/**
 * Guards the maintenance client that creates/drops databases. It must be on
 * the `postgres` maintenance database on the already-validated server; the
 * connection string is built from the canonical target, but this check makes
 * a wrong maintenance target fail before any DDL.
 */
export async function assertMaintenanceDatabase(
  prisma: PrismaClient,
): Promise<void> {
  const actual = await readCurrentDatabase(prisma);
  if (actual !== MAINTENANCE_DATABASE_NAME) {
    throw new Error(
      `Maintenance connection is on database "${actual}", expected "${MAINTENANCE_DATABASE_NAME}"; refusing to create or drop anything.`,
    );
  }
}

export async function assertDatabaseMarker(
  prisma: PrismaClient,
): Promise<void> {
  const marker = await readDatabaseMarker(prisma);
  if (marker !== EXPECTED_DATABASE_MARKER) {
    throw new Error(
      `Database marker mismatch (expected "${EXPECTED_DATABASE_MARKER}", got "${marker ?? '(none)'}"). ` +
        'This database is not positively identified as disposable, so nothing will touch it. ' +
        'If it is a leftover test database, drop it from the PostgreSQL server and run "pnpm test:integration:init" ' +
        '(the initializer refuses to drop unmarked databases).',
    );
  }
}

export async function setDatabaseMarker(prisma: PrismaClient): Promise<void> {
  // Both values are module constants (no user input), so identifier/string
  // interpolation is safe here.
  await prisma.$executeRawUnsafe(
    `COMMENT ON DATABASE "${EXPECTED_DATABASE_NAME}" IS '${EXPECTED_DATABASE_MARKER}'`,
  );
}

/**
 * Connects and verifies the destination before any test can truncate or write.
 * Callers must use this instead of `createPrismaClient` + `$connect` directly.
 */
export async function connectVerifiedPrisma(
  connectionUrl: string,
): Promise<PrismaClient> {
  const target = assertSafeIntegrationTarget(connectionUrl);
  const prisma = createPrismaClient(target.connectionString);
  await prisma.$connect();
  try {
    await assertConnectedDatabase(prisma, target);
    await assertDatabaseMarker(prisma);
  } catch (error) {
    await prisma.$disconnect();
    throw error;
  }
  return prisma;
}
