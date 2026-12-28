import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import type { Request } from 'express';

import { ClerkAuthGuard } from '../clerk-auth/clerk-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { Public } from '../public/public.decorator.js';
import { Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { UserClerkId } from '../user-clerk-id/user-clerk-id.decorator.js';
import { CreateSubjectDto } from './dtos/create-subject.dto.js';
import { CreateSubjectWishDto } from './dtos/create-subject-wish.dto.js';
import { UpdateSubjectDto } from './dtos/update-subject.dto.js';
import { SubjectsService } from './subjects.service.js';

@UseGuards(ClerkAuthGuard, RolesGuard)
@Controller('subjects')
export class SubjectsController {
  constructor(private readonly subjectsService: SubjectsService) {}

  @Roles(UserRole.ADMIN)
  @Post()
  create(@Body() dto: CreateSubjectDto) {
    return this.subjectsService.create(dto);
  }

  @Public()
  @Get()
  @ApiQuery({
    name: 'includeInactive',
    required: false,
    type: Boolean,
    description:
      'Admins only: include deactivated subjects. Ignored for anyone else.',
  })
  findAll(
    @Query('includeInactive') includeInactive: string | undefined,
    @Req() request: Request,
  ) {
    // req.auth is a function once clerkMiddleware() ran (production); it is
    // absent in e2e, where getAuth() would throw — so call it directly
    // instead of getAuth(). It also returns null while a Clerk handshake is
    // pending, so use optional chaining twice; callers without usable auth
    // simply get the active-only list.
    const auth = (
      request as Request & {
        auth?: () => { userId?: string | null } | null;
      }
    ).auth;
    const clerkId = auth?.()?.userId ?? null;
    return this.subjectsService.findAll({
      includeInactive: includeInactive === 'true',
      clerkId,
    });
  }

  // Declared before the public ':id' route: otherwise GET /subjects/wishes
  // would be read as findOne('wishes').
  @Post('wishes')
  createWish(
    @Body() dto: CreateSubjectWishDto,
    @UserClerkId() clerkId: string | null,
  ) {
    if (clerkId === null) throw new UnauthorizedException();
    return this.subjectsService.createWish(clerkId, dto.name);
  }

  @Roles(UserRole.ADMIN)
  @Get('wishes')
  listWishes() {
    return this.subjectsService.listWishes();
  }

  @Public()
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.subjectsService.findOne(id);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateSubjectDto) {
    return this.subjectsService.update(id, dto);
  }

  @Roles(UserRole.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.subjectsService.remove(id);
  }
}
