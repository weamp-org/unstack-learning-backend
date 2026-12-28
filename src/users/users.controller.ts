import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';

import { ClerkAuthGuard } from '../clerk-auth/clerk-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { UserClerkId } from '../user-clerk-id/user-clerk-id.decorator.js';
import { ListUsersDto } from './dtos/list-users.dto.js';
import { UpdateProfileDto } from './dtos/update-profile.dto.js';
import { UpdateUserRoleDto } from './dtos/update-user-role.dto.js';
import { UsersService } from './users.service.js';

@UseGuards(ClerkAuthGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  // Declared before ':id/role' so a future '@Get(':id')' can't shadow it —
  // Nest matches routes in declaration order.
  @Get('me')
  findMe(@UserClerkId() clerkId: string | null) {
    // ClerkAuthGuard guarantees an authenticated caller with a provisioned
    // record; the null check is defensive against guard ordering changes.
    if (clerkId === null) throw new UnauthorizedException();
    return this.usersService.findMe(clerkId);
  }

  // Also before ':id/role': both routes are PATCH with two segments, so 'me'
  // would otherwise be read as the :id param. Any authenticated user may edit
  // their own profile: bio is only displayed for teachers and school only for
  // learners, so the endpoint needs no role branching.
  @Patch('me/profile')
  updateProfile(
    @Body() dto: UpdateProfileDto,
    @UserClerkId() clerkId: string | null,
  ) {
    if (clerkId === null) throw new UnauthorizedException();
    return this.usersService.updateProfile(clerkId, dto);
  }

  @Roles(UserRole.ADMIN)
  @Get()
  findAll(@Query() query: ListUsersDto) {
    return this.usersService.findAll(query);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id/role')
  async updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateUserRoleDto,
    @UserClerkId() clerkId: string | null,
  ) {
    // Admins cannot change their own role: a self-demotion would leave no
    // admin able to restore access (roles are assigned only via this
    // endpoint or directly in the database).
    if (clerkId !== null && id === clerkId) {
      throw new ForbiddenException('You cannot change your own role');
    }

    return this.usersService.updateRole(id, dto.role);
  }
}
