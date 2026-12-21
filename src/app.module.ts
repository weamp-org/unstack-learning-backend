import { MiddlewareConsumer, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AdminStatsModule } from './admin-stats/admin-stats.module.js';
import { ClerkAuthGuard } from './clerk-auth/clerk-auth.guard.js';
import { GlobalExceptionFilter } from './filters/global-exception.filter.js';
import { HelpRequestsModule } from './help-requests/help-requests.module.js';
import { LoggingMiddleware } from './logging/logging.middleware.js';
import { MediaModule } from './media/media.module.js';
import { pinoConfig } from './logging/pino.config.js';
import { ALL_ROUTES } from './logging/routes.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { StorageModule } from './storage/storage.module.js';
import { PushModule } from './push/push.module.js';
import { UsersModule } from './users/users.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';
import { SubjectsModule } from './subjects/subjects.module.js';
import { TeachersModule } from './teachers/teachers.module.js';
import { throttleTracker } from './throttling/throttle-tracker.js';

@Module({
  imports: [
    LoggerModule.forRoot(pinoConfig),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
      // Runs before any provider (e.g. PrismaService) is constructed, so a
      // missing DATABASE_URL fails here with the custom message instead of
      // surfacing later from a provider constructor.
      validate: (config: Record<string, unknown>) => {
        if (!config['DATABASE_URL']) {
          throw new Error('DATABASE_URL environment variable is not set');
        }
        return config;
      },
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000, // 1 minute
        limit: 100, // 100 requests per minute per client
        // Clerk's middleware attaches the session to `req.auth` as a callable
        // (see `getAuth(request)`); the tracker handles both that and plain
        // objects. Authenticated requests are tracked by Clerk user ID,
        // anonymous ones fall back to IP.
        getTracker: throttleTracker,
      },
    ]),
    PrismaModule,
    StorageModule,
    MediaModule,
    AdminStatsModule,
    HelpRequestsModule,
    NotificationsModule,
    PushModule,
    SubjectsModule,
    TeachersModule,
    UsersModule,
    WebhooksModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    ClerkAuthGuard,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
  ],
})
export class AppModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggingMiddleware).forRoutes(ALL_ROUTES);
  }
}
