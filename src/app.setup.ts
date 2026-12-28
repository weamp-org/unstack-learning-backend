import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { ValidationPipeOptions } from '@nestjs/common';

/**
 * Application-wide HTTP configuration shared by `main.ts` and the e2e test
 * harness. Anything here must be safe to apply in every environment; env
 * specific wiring (CORS, Clerk middleware, Swagger, fail-fast checks) stays in
 * `main.ts`.
 */
export const API_GLOBAL_PREFIX = 'api/v1';

export const VALIDATION_PIPE_OPTIONS: ValidationPipeOptions = {
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: {
    enableImplicitConversion: true,
  },
};

/**
 * Applies the configuration every deployed instance has: the `/api/v1` prefix
 * and the request validation/transformation pipeline.
 *
 * E2E tests call this through `test/utils/create-test-app.ts`, so a DTO or pipe
 * change cannot silently diverge between tests and production.
 */
export function configureApplication(app: INestApplication): void {
  app.setGlobalPrefix(API_GLOBAL_PREFIX);
  app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
}
