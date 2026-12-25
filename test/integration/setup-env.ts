import {
  assertSafeIntegrationTarget,
  resolveIntegrationDatabaseUrl,
} from './env.js';

/**
 * Runs in every test worker before modules load. Puts the dedicated,
 * canonical URL where specs can read it, after validating it. Throws (fails
 * the suite) when the variable is missing or unsafe — there is no fallback to
 * `DATABASE_URL`, and query parameters/fragments are rejected.
 */
const target = assertSafeIntegrationTarget(resolveIntegrationDatabaseUrl());
process.env.INTEGRATION_DATABASE_URL = target.connectionString;
