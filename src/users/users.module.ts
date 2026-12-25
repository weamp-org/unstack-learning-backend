import { Global, Module } from '@nestjs/common';

import { NotificationsModule } from '../notifications/notifications.module.js';
import { UserDeletionService } from './user-deletion.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Global()
@Module({
  imports: [NotificationsModule],
  controllers: [UsersController],
  providers: [UsersService, UserDeletionService],
  exports: [UserDeletionService],
})
export class UsersModule {}
