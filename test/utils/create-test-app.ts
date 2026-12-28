import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import { App } from 'supertest/types';

import { AppModule } from '../../src/app.module';
import { configureApplication } from '../../src/app.setup';
import { ClerkAuthGuard } from '../../src/clerk-auth/clerk-auth.guard';

/**
 * Either a fixed Clerk user id, or a per-request resolver. The resolver form
 * lets one booted app serve several callers (needed to prove rate-limit
 * buckets are per user); return `null` to mimic Clerk's callable when there is
 * no session (handshake or signed out).
 */
export type StubAuthUserId = string | ((req: Request) => string | null);

export interface CreateTestAppOptions {
  /**
   * Installs the branded stub-auth middleware for this Clerk user id (or the
   * per-request resolver above), so the real guard chain runs without Clerk
   * keys or network access.
   */
  authUserId?: StubAuthUserId;
  /**
   * Replaces the real Clerk guard with a deny stub. Used for anonymous cases:
   * e2e never runs `clerkMiddleware()`, so `getAuth()` would throw and the
   * route would 500 instead of 401.
   */
  denyAuth?: boolean;
  /** Suite-specific provider/guard overrides, applied before compilation. */
  configure?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

/**
 * Branded stub matching `@clerk/express`'s `requestHasAuthObject` check:
 * `req.auth` must be a function carrying the package's brand, and the token
 * type must read `session_token` or `getAuth()` reports a signed-out request.
 * The callable returns `null` when the resolver has no user, which is what
 * Clerk does for unauthenticated and handshake requests.
 */
export function installStubAuth(
  app: INestApplication,
  authUserId: StubAuthUserId,
): void {
  const resolve: (req: Request) => string | null =
    typeof authUserId === 'function' ? authUserId : () => authUserId;
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const stubAuth = Object.assign(
      () => {
        const userId = resolve(req);
        return userId ? { userId, tokenType: 'session_token' } : null;
      },
      { [Symbol.for('@clerk/express.auth')]: true },
    );
    (req as unknown as Record<string, unknown>).auth = stubAuth;
    next();
  });
}

/**
 * Builds an e2e application with the same application-wide configuration as
 * production (`configureApplication`), including `rawBody: true`.
 *
 * Deliberately omitted: `clerkMiddleware()`, CORS and Swagger, which need
 * environment configuration and are covered manually. Guard/role behaviour is
 * still exercised through the real guard chain plus the stub auth above.
 */
export async function createTestApp(
  options: CreateTestAppOptions = {},
): Promise<INestApplication<App>> {
  let builder = Test.createTestingModule({ imports: [AppModule] });

  if (options.denyAuth) {
    builder = builder.overrideGuard(ClerkAuthGuard).useValue({
      canActivate: () => {
        throw new UnauthorizedException();
      },
    });
  }
  if (options.configure) {
    builder = options.configure(builder);
  }

  const moduleFixture = await builder.compile();
  const app = moduleFixture.createNestApplication<INestApplication<App>>({
    rawBody: true,
  });
  configureApplication(app);
  if (options.authUserId) {
    installStubAuth(app, options.authUserId);
  }
  await app.init();
  return app;
}
