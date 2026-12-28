# Testing

## Overview

The template uses [Jest](https://jestjs.io/) for both unit tests (`*.spec.ts`) and e2e tests (`*.e2e-spec.ts`). Unit tests use `ts-jest` to compile TypeScript; e2e tests use a separate Jest config.

---

## Running tests

```bash
# Unit tests
pnpm test

# Unit tests with coverage
pnpm test:cov

# E2E tests
pnpm test:e2e

# Integration tests (real PostgreSQL; see below)
pnpm test:integration

# Unit tests in watch mode
pnpm test:watch
```

## Unit tests

### Configuration (in `package.json`)

```json
{
  "jest": {
    "moduleNameMapper": {
      "^src/(.*)$": "<rootDir>/$1",
      "^(\\.{1,2}/.*)\\.js$": "$1"
    },
    "rootDir": "src",
    "testRegex": ".*\\.spec\\.ts$",
    "transform": { "^.+\\.ts$": "ts-jest" },
    "testEnvironment": "node"
  }
}
```

Note: the `.js` extension mapper is required because TypeScript's `nodenext` module resolution uses explicit `.js` extensions in imports, but Jest's resolver doesn't strip them automatically.

### Patterns

#### Mocking PrismaService

Use a mock object that mimics the Prisma client interface:

```ts
const mockPrismaService = {
  user: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
};
```

Pass it via the module's `providers` override:

```ts
const module = await Test.createTestingModule({
  providers: [
    UsersService,
    { provide: PrismaService, useValue: mockPrismaService },
  ],
}).compile();
```

#### Testing services

```ts
describe('UsersService', () => {
  let service: UsersService;
  let prisma: typeof mockPrismaService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get(UsersService);
    prisma = module.get(PrismaService);
  });

  it('should create a user', async () => {
    const dto = { id: '1', name: 'Test', email: 'test@test.com' };
    mockPrismaService.user.create.mockResolvedValue(dto);
    expect(await service.create(dto)).toEqual(dto);
  });
});
```

#### Testing controllers

Mock the service, inject it, and stub the guards that decorate guarded
controllers. Without the overrides Nest cannot resolve the guards' own
dependencies and module compilation fails.

```ts
const mockUsersService = {
  create: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  update: jest.fn(),
  remove: jest.fn(),
};

beforeEach(async () => {
  const module = await Test.createTestingModule({
    controllers: [UsersController],
    providers: [{ provide: UsersService, useValue: mockUsersService }],
  })
    .overrideGuard(ClerkAuthGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(RolesGuard)
    .useValue({ canActivate: () => true })
    .compile();

  controller = module.get(UsersController);
});
```

#### Testing guards

`ClerkAuthGuard` and `RolesGuard` both use the `Reflector` to check decorator metadata. Provide a mock execution context:

```ts
const mockReflector = {
  get: jest.fn(),
  getAllAndOverride: jest.fn(),
};

beforeEach(async () => {
  const module = await Test.createTestingModule({
    providers: [
      ClerkAuthGuard,
      RolesGuard,
      { provide: Reflector, useValue: mockReflector },
      { provide: PrismaService, useValue: mockPrismaService },
    ],
  }).compile();

  guard = module.get(ClerkAuthGuard);
});
```

For testing guard logic, create a mock `ExecutionContext` whose `req.auth` is a
branded callable — `getAuth()` rejects a plain `{ userId }` object. Returning
`null` from the callable mimics Clerk's handshake state.

```ts
const stubAuth = (userId: string | null) =>
  Object.assign(
    () => (userId ? { userId, tokenType: 'session_token' } : null),
    { [Symbol.for('@clerk/express.auth')]: true },
  );

const mockContext = (userId: string | null) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ auth: stubAuth(userId) }),
    }),
    getHandler: () => null,
    getClass: () => null,
  }) as unknown as ExecutionContext;
```

## E2E tests

### Configuration (`test/jest-e2e.json`)

```json
{
  "moduleFileExtensions": ["js", "json", "ts"],
  "rootDir": ".",
  "testEnvironment": "node",
  "testRegex": ".e2e-spec.ts$",
  "setupFiles": ["<rootDir>/setup-e2e.ts"],
  "transform": { "^.+\\.(t|j)s$": "ts-jest" },
  "moduleNameMapper": {
    "^src/(.*)$": "<rootDir>/../src/$1",
    "^(\\.{1,2}/.*)\\.js$": "$1"
  }
}
```

### Patterns

E2E tests use a shared bootstrap from `test/utils/create-test-app.ts`. It
creates the Nest application with the same `rawBody: true` factory option as
`src/main.ts`, then applies the shared HTTP configuration from
`src/app.setup.ts` — the `/api/v1` global prefix and the production
`ValidationPipe` — so DTO validation, request transformation and webhook raw
bodies are actually exercised.

```ts
import { createTestApp } from './utils/create-test-app';

beforeEach(async () => {
  app = await createTestApp({
    authUserId: 'learner-1',
    configure: (builder) =>
      builder.overrideProvider(PrismaService).useValue(prismaMock),
  });
});
```

`clerkMiddleware()`, CORS, Swagger and the pino `LoggerErrorInterceptor` stay in
`src/main.ts` and are not covered by e2e; verify them manually. Any other
application-wide HTTP configuration belongs in `src/app.setup.ts` so production
and tests cannot drift.

Use `authUserId` for signed-in cases: it installs the branded `req.auth` stub
that lets the real `ClerkAuthGuard`/`RolesGuard` chain run without Clerk keys.
It also accepts a `(req) => userId` resolver when one booted app must serve
several callers, as the rate-limit tests do. Use `denyAuth: true` for anonymous
cases; it replaces the real guard with a deny stub, because e2e never runs
`clerkMiddleware()` and `getAuth()` would otherwise throw (500) instead of
returning 401.

DTO validation happens before the controller, so a request with an unexpected
field or an invalid value returns 400 even when the service mock would accept
it. Add boundary tests in `test/dto-validation.e2e-spec.ts` when adding a new
DTO.

Use Supertest for HTTP assertions:

```ts
it('GET /api/v1', () => {
  return request(app.getHttpServer())
    .get('/api/v1')
    .expect(200)
    .expect({ status: 'ok', service: 'unstack-learning-backend' });
});
```

### Tips

- Always call `await app.close()` in `afterAll`/`afterEach` to clean up
- Override any provider that makes external connections (database, Clerk API)
- Do not call `setGlobalPrefix` or install pipes in a spec; `createTestApp`
  owns that configuration
- `test/setup-e2e.ts` (wired via `setupFiles`) supplies dummy env values for
  providers that validate configuration at construction. It also sets
  `LOG_LEVEL=silent` so pino's pretty-print transport worker cannot outlive the
  Jest process after a high-volume suite; override `LOG_LEVEL` when debugging
- Global rate limiting is covered in `test/throttling.e2e-spec.ts`; its `LIMIT`
  must stay in sync with the `ThrottlerModule` options in `src/app.module.ts`
- Run `pnpm exec jest --config ./test/jest-e2e.json --randomize` to check that
  suites do not depend on execution order

## Integration tests (PostgreSQL)

`test/integration/` runs the real application against a **real PostgreSQL
database**. Prisma is not mocked: transactions, constraints, cascades and
migrations are exercised as deployed. Only external services are doubled
(Clerk via the Stage 1 auth stub, R2/S3 and web-push via in-memory stand-ins).

### Database safety model

The suite may only touch one dedicated, disposable database:

- Connection comes from `INTEGRATION_DATABASE_URL` only. `DATABASE_URL` is
  **never** used as a fallback, so a development/production connection string
  cannot leak in.
- The URL must be a plain connection string: **no query parameters and no
  fragment**. PostgreSQL drivers honour `?host=`, `?port=` and `?user=`, which
  would otherwise override the validated target, so such URLs are rejected
  before any connection.
- The database name must be exactly `unstack_learning_integration_test`.
- The host must be loopback (`localhost`, `127.0.0.1` or `::1`).
- The database must carry the identity marker
  `unstack-learning integration tests: disposable` in its PostgreSQL comment.
- The actual target is confirmed with `SELECT current_database()` before any
  migration, truncation or query.
- The maintenance connection is confirmed to be on the `postgres` database
  before creating or dropping anything.

Every check fails closed. The app Prisma client, the maintenance connection and
the Prisma CLI all use the same canonical, guard-validated connection string;
driver-level parameters cannot redirect the host, port, database or credentials.
Prisma CLI commands receive that URL as their own `DATABASE_URL`, so the parent
environment and `.env` files are left untouched.

### Local setup

Add the variable (see `.env.local.example`, and use your `POSTGRES_PORT`):

```bash
INTEGRATION_DATABASE_URL="postgresql://postgres:password@localhost:5432/unstack_learning_integration_test"
```

Then initialise once. The command verifies the target first; if the database
already exists, it is dropped and recreated **only after its identity marker
checks out** (an unmarked database is never destroyed). Migrations are then
applied from empty, so every run exercises the full migration history:

```bash
pnpm test:integration:init
```

Run the suite (validates the target and applies pending migrations only):

```bash
pnpm test:integration
```

The runner enables Node's `--experimental-vm-modules`, because Prisma 7's WASM
query compiler loads through a dynamic `import()` that Jest's CommonJS VM
requires the flag for. Always run the suite through the npm script.

A marker mismatch (for example, a leftover database with the right name but no
marker) aborts before anything is dropped or written; drop such a database
manually and run `test:integration:init` again.

The suite runs serially and truncates application tables between tests
(`_prisma_migrations` is preserved). `test/integration/migrations.integration-spec.ts`
checks the migration history, enums, unique indexes and foreign-key delete
rules directly. `test/integration/guard.integration-spec.ts` covers the safety
guard itself: query/fragment rejection, canonical URLs, maintenance-database
verification, and rejection in the real entrypoint before any connection.

### CI

The `integration` job in `.github/workflows/ci.yml` starts a dedicated
`postgres:18` service on `127.0.0.1`. `test:integration:init` creates the marked
database and applies every migration from empty, then `test:integration` runs
the suite. The unit/e2e job is unchanged.
