import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import {
  assertMaintenanceDatabase,
  connectVerifiedPrisma,
  createPrismaClient,
  readCurrentDatabase,
} from './db/guard.js';
import {
  assertSafeIntegrationTarget,
  EXPECTED_DATABASE_NAME,
  maintenanceConnectionString,
  resolveIntegrationDatabaseUrl,
} from './env.js';

const BASE = `postgresql://postgres:secret@localhost:5432/${EXPECTED_DATABASE_NAME}`;

describe('Integration database guard', () => {
  it.each([
    ['host query', `${BASE}?host=evil.example.com`],
    ['port query', `${BASE}?port=5999`],
    ['user query', `${BASE}?user=other`],
    ['combined queries', `${BASE}?host=evil.example.com&port=5999&user=other`],
    ['fragment', `${BASE}#fragment`],
    ['bare query marker', `${BASE}?`],
    ['query in fragment', `${BASE}#?host=evil.example.com`],
  ])('rejects %s', (_label, url) => {
    expect(() => assertSafeIntegrationTarget(url)).toThrow(
      /query parameters|fragment/,
    );
  });

  it('accepts loopback targets and keeps an encoded "?" in credentials', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      const url = `postgresql://u:p%3Fw@${host}:5432/${EXPECTED_DATABASE_NAME}`;
      const target = assertSafeIntegrationTarget(url);
      expect(target.connectionString).toContain('u:p%3Fw@');
      expect(target.connectionString).not.toContain('?');
      expect(target.connectionString).not.toContain('#');
    }
  });

  it('still rejects wrong names, protocols and non-loopback hosts', () => {
    expect(() =>
      assertSafeIntegrationTarget(
        'postgresql://postgres:secret@localhost:5432/unstack-learning',
      ),
    ).toThrow(/must point at/);
    expect(() =>
      assertSafeIntegrationTarget(
        `mysql://postgres:secret@localhost:5432/${EXPECTED_DATABASE_NAME}`,
      ),
    ).toThrow(/postgresql:\/\//);
    expect(() =>
      assertSafeIntegrationTarget(
        `postgresql://postgres:secret@db.example.com:5432/${EXPECTED_DATABASE_NAME}`,
      ),
    ).toThrow(/loopback host/);
  });

  it('derives a maintenance URL on the same server without query or fragment', () => {
    const target = assertSafeIntegrationTarget(
      `postgresql://u:p@localhost:5435/${EXPECTED_DATABASE_NAME}`,
    );
    expect(maintenanceConnectionString(target)).toBe(
      'postgresql://u:p@localhost:5435/postgres',
    );
  });

  it('verifies the maintenance connection is the postgres database', async () => {
    const target = assertSafeIntegrationTarget(resolveIntegrationDatabaseUrl());
    const admin = createPrismaClient(maintenanceConnectionString(target));
    try {
      await admin.$connect();
      await expect(assertMaintenanceDatabase(admin)).resolves.toBeUndefined();
      await expect(readCurrentDatabase(admin)).resolves.toBe('postgres');
    } finally {
      await admin.$disconnect();
    }
  });

  it('rejects a target-database client as a maintenance connection', async () => {
    const prisma = await connectVerifiedPrisma(resolveIntegrationDatabaseUrl());
    try {
      await expect(assertMaintenanceDatabase(prisma)).rejects.toThrow(
        /expected "postgres"/,
      );
    } finally {
      await prisma.$disconnect();
    }
  });
});

describe('Integration guard runs before any database work', () => {
  const prepareScript = resolve(
    process.cwd(),
    'test/integration/db/prepare.ts',
  );

  function runPrepare(url: string) {
    return spawnSync('pnpm', ['exec', 'tsx', prepareScript], {
      cwd: process.cwd(),
      env: { ...process.env, INTEGRATION_DATABASE_URL: url },
      encoding: 'utf8',
      timeout: 30_000,
      shell: process.platform === 'win32',
    });
  }

  it.each([
    ['host query', `${BASE}?host=192.0.2.1`],
    ['port query', `${BASE}?port=5999`],
    ['user query', `${BASE}?user=other`],
    ['combined queries', `${BASE}?host=192.0.2.1&port=5999&user=other`],
    ['fragment', `${BASE}#fragment`],
  ])(
    'rejects %s in the real init/check entrypoint before connecting',
    (_label, url) => {
      const result = runPrepare(url);
      const stdout = String(result.stdout ?? '');
      const stderr = String(result.stderr ?? '');

      expect(result.status).toBe(1);
      // The target banner is printed only after the guard passes; it must not
      // appear, proving failure happened before any connection attempt.
      expect(stdout).not.toContain('[integration] target');
      expect(stderr).toContain('must not contain');
    },
  );
});
