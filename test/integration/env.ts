import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'dotenv';

/**
 * The only database the integration suite may touch. The name is deliberately
 * unlike the development database (`unstack-learning`) and is checked exactly.
 */
export const EXPECTED_DATABASE_NAME = 'unstack_learning_integration_test';

/**
 * Positive identity marker written to the database comment. A matching name on
 * a loopback host is not proof the database is disposable, so the setup command
 * writes this marker and every later step verifies it before touching data.
 */
export const EXPECTED_DATABASE_MARKER =
  'unstack-learning integration tests: disposable';

/**
 * The maintenance database used only to create/drop the integration database.
 * Every maintenance connection is verified against this name before DDL.
 */
export const MAINTENANCE_DATABASE_NAME = 'postgres';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);

export interface IntegrationTarget {
  url: URL;
  databaseName: string;
  host: string;
  port: string;
  /**
   * Canonical connection string that every consumer (app Prisma client,
   * maintenance connection, Prisma CLI) must use. It never contains a query
   * string or fragment, so the driver has nothing it can use to override the
   * validated host, port, database or credentials.
   */
  connectionString: string;
  /** Safe for logs: never includes credentials. */
  redacted: string;
}

/**
 * Reads the dedicated integration variable only. `DATABASE_URL` is never used
 * as a fallback, so an ambient development/production connection string cannot
 * reach the integration suite by accident.
 *
 * `.env.local`/`.env` are read with dotenv.parse and only this one key is
 * taken; the rest of those files is not loaded into `process.env`.
 */
export function resolveIntegrationDatabaseUrl(): string {
  if (process.env.INTEGRATION_DATABASE_URL) {
    return process.env.INTEGRATION_DATABASE_URL;
  }
  for (const file of ['.env.local', '.env']) {
    const path = resolve(process.cwd(), file);
    if (!existsSync(path)) continue;
    const parsed = parse(readFileSync(path));
    if (parsed.INTEGRATION_DATABASE_URL) {
      return parsed.INTEGRATION_DATABASE_URL;
    }
  }
  throw new Error(
    `INTEGRATION_DATABASE_URL is not set. Point it at a disposable PostgreSQL database named "${EXPECTED_DATABASE_NAME}" on localhost, then run "pnpm test:integration:init". DATABASE_URL is deliberately not used as a fallback.`,
  );
}

/**
 * Validates the target before any connection, migration or destructive
 * operation. Fails closed: every rejection below means the caller aborts.
 */
export function assertSafeIntegrationTarget(rawUrl: string): IntegrationTarget {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(
      'INTEGRATION_DATABASE_URL is not a valid connection URL; refusing to touch any database.',
    );
  }

  if (!POSTGRES_PROTOCOLS.has(url.protocol)) {
    throw new Error(
      `INTEGRATION_DATABASE_URL must use postgresql:// or postgres:// (got "${url.protocol}"); refusing to continue.`,
    );
  }

  // Query parameters are rejected outright, not merely ignored. `pg` (via
  // pg-connection-string) honours ?host=, ?port= and ?user=/?password=, so a
  // URL that looks loopback-safe here could connect somewhere else, and the
  // Prisma CLI parses some of them differently from the app client. Fragments
  // are rejected for the same reason: the canonical URL must be the only
  // thing any consumer sees.
  if (rawUrl.includes('?') || url.search !== '') {
    throw new Error(
      'INTEGRATION_DATABASE_URL must not contain query parameters (e.g. ?host=, ?port=, ?user=). ' +
        'The PostgreSQL driver honours them and they can override the validated host, port, database or credentials. ' +
        'Use a plain connection string with no "?".',
    );
  }
  if (rawUrl.includes('#') || url.hash !== '') {
    throw new Error(
      'INTEGRATION_DATABASE_URL must not contain a fragment (the part after "#"). Use a plain connection string.',
    );
  }

  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (databaseName !== EXPECTED_DATABASE_NAME) {
    throw new Error(
      `INTEGRATION_DATABASE_URL must point at "${EXPECTED_DATABASE_NAME}" (got "${databaseName || '(none)'}"); refusing to continue.`,
    );
  }

  const host = url.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `INTEGRATION_DATABASE_URL must use a loopback host (localhost, 127.0.0.1 or ::1), not "${url.hostname}"; refusing to continue.`,
    );
  }

  // Defensive: the checks above already guarantee these are empty.
  url.search = '';
  url.hash = '';

  const port = url.port || '5432';
  return {
    url,
    databaseName,
    host,
    port,
    connectionString: url.toString(),
    redacted: `${url.protocol}//${url.hostname}:${port}/${databaseName}`,
  };
}

/**
 * Connection string for the `postgres` maintenance database on the same
 * validated server. Built from the canonical target URL, so it inherits the
 * validated host/port/credentials and cannot carry driver overrides.
 */
export function maintenanceConnectionString(target: IntegrationTarget): string {
  const url = new URL(target.connectionString);
  url.pathname = `/${MAINTENANCE_DATABASE_NAME}`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function describeIntegrationTarget(target: IntegrationTarget): string {
  return target.redacted;
}
