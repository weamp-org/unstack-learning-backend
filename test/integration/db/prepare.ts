import {
  assertSafeIntegrationTarget,
  describeIntegrationTarget,
  EXPECTED_DATABASE_NAME,
  maintenanceConnectionString,
  resolveIntegrationDatabaseUrl,
  type IntegrationTarget,
} from '../env.js';
import {
  assertConnectedDatabase,
  assertDatabaseMarker,
  assertMaintenanceDatabase,
  createPrismaClient,
  setDatabaseMarker,
} from './guard.js';
import { runPrismaCli } from './prisma-cli.js';

/**
 * Database preparation for the integration suite.
 *
 *   --init   recreate the dedicated database from scratch (drop + create),
 *            re-apply the identity marker, then migrate from empty
 *   (default) validate the target and apply pending migrations only
 *
 * Safety ordering: the URL is validated (protocol, no query/fragment, exact
 * database name, loopback host) before any connection. Every client — the
 * target client, the maintenance client and the Prisma CLI — is built from the
 * canonical target connection string, so driver-level parameters cannot
 * redirect the host, port, database or credentials. If the database already
 * exists, its identity marker is verified before it is dropped. The
 * maintenance client is verified to be on the `postgres` database before any
 * CREATE/DROP. Every failure exits non-zero.
 *
 * `prisma migrate reset` is intentionally not used: recreating the marked
 * database gives the same clean-from-empty result without relying on an
 * interactive confirmation flag.
 */

async function readDatabaseExistence(
  target: IntegrationTarget,
): Promise<boolean> {
  const admin = createPrismaClient(maintenanceConnectionString(target));
  try {
    await admin.$connect();
    // Read-only, but confirmed before using the maintenance database.
    await assertMaintenanceDatabase(admin);
    const rows = await admin.$queryRaw<{ exists: boolean }[]>`
      SELECT EXISTS(
        SELECT 1 FROM pg_database WHERE datname = ${EXPECTED_DATABASE_NAME}
      ) AS exists
    `;
    return rows[0]?.exists ?? false;
  } finally {
    await admin.$disconnect();
  }
}

async function assertExistingDatabaseIsDisposable(
  target: IntegrationTarget,
): Promise<void> {
  const prisma = createPrismaClient(target.connectionString);
  try {
    await prisma.$connect();
    await assertConnectedDatabase(prisma, target);
    // Throws when the marker is absent or different: we refuse to drop it.
    await assertDatabaseMarker(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function recreateDatabase(target: IntegrationTarget): Promise<void> {
  const existed = await readDatabaseExistence(target);

  if (existed) {
    await assertExistingDatabaseIsDisposable(target);
  }

  const admin = createPrismaClient(maintenanceConnectionString(target));
  try {
    await admin.$connect();
    // Verified immediately before the destructive DDL, on this connection.
    await assertMaintenanceDatabase(admin);
    if (existed) {
      await admin.$executeRawUnsafe(
        `DROP DATABASE "${EXPECTED_DATABASE_NAME}" WITH (FORCE)`,
      );
      console.log(
        `[integration] dropped disposable database ${EXPECTED_DATABASE_NAME}`,
      );
    }
    await admin.$executeRawUnsafe(
      `CREATE DATABASE "${EXPECTED_DATABASE_NAME}"`,
    );
    console.log(`[integration] created database ${EXPECTED_DATABASE_NAME}`);
  } finally {
    await admin.$disconnect();
  }
}

async function markAndVerify(target: IntegrationTarget): Promise<void> {
  const prisma = createPrismaClient(target.connectionString);
  try {
    await prisma.$connect();
    await assertConnectedDatabase(prisma, target);
    await setDatabaseMarker(prisma);
    await assertDatabaseMarker(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function verifyIdentity(target: IntegrationTarget): Promise<void> {
  const prisma = createPrismaClient(target.connectionString);
  try {
    await prisma.$connect();
    await assertConnectedDatabase(prisma, target);
    await assertDatabaseMarker(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const mode = process.argv.includes('--init') ? 'init' : 'check';
  const target = assertSafeIntegrationTarget(resolveIntegrationDatabaseUrl());
  console.log(
    `[integration] target ${describeIntegrationTarget(target)} (${mode})`,
  );

  if (mode === 'init') {
    await recreateDatabase(target);
    await markAndVerify(target);
    runPrismaCli(['migrate', 'deploy'], target.connectionString);
    // Confirm the marker and connection survived migration before success.
    await verifyIdentity(target);
    console.log('[integration] database recreated; all migrations applied');
    return;
  }

  await verifyIdentity(target);
  runPrismaCli(['migrate', 'deploy'], target.connectionString);
  console.log('[integration] database verified; migrations up to date');
}

void main().catch((error: unknown) => {
  console.error(`[integration] refusing to continue: ${describeError(error)}`);
  process.exitCode = 1;
});

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const message = error.message.trim();
  const parts = [
    `${error.name}: ${
      message.length > 0 ? message : 'database unreachable or query failed'
    }`,
  ];
  const meta = (error as { meta?: unknown }).meta;
  if (meta !== undefined) {
    try {
      parts.push(`meta: ${JSON.stringify(meta)}`);
    } catch {
      parts.push('meta: [unserialisable]');
    }
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error && cause.message) {
    parts.push(`cause: ${cause.message}`);
  }
  return parts.join(' | ');
}
