import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ListUsersDto } from './dtos/list-users.dto.js';
import { UpdateProfileDto } from './dtos/update-profile.dto.js';

function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async updateRole(id: string, role: UserRole) {
    // A missing user raises P2025, translated to 404 by GlobalExceptionFilter.
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: { role },
        omit: { clerkSyncedAt: true },
      });
      // A demoted teacher must lose their subject links: those drive request
      // notifications and the open-request review fallback.
      if (role === UserRole.STUDENT) {
        await tx.teacherSubject.deleteMany({ where: { teacherId: id } });
      }
      return user;
    });
  }

  async updateProfile(clerkId: string, dto: UpdateProfileDto) {
    const data: { bio?: string | null; school?: string | null } = {};
    // Empty strings clear a field so "not set" has one representation (null).
    if (dto.bio !== undefined) data.bio = blankToNull(dto.bio);
    if (dto.school !== undefined) data.school = blankToNull(dto.school);
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Nothing to update');
    }
    return this.prisma.user.update({
      where: { id: clerkId },
      data,
      omit: { clerkSyncedAt: true },
    });
  }

  async findMe(clerkId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: clerkId },
      omit: { clerkSyncedAt: true },
    });
    if (!user) throw new NotFoundException(`User ${clerkId} not found`);
    return user;
  }

  async findAll(query: ListUsersDto) {
    const { q, role } = query;
    // Founder-stage roster: newest first, capped at 50, no pagination yet.
    return this.prisma.user.findMany({
      where: {
        ...(role ? { role } : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      omit: { clerkSyncedAt: true },
    });
  }
}
