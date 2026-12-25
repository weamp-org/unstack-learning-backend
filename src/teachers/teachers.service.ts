import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { localDateStr, overrideCutoff } from '../notifications/availability.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isValidTime } from './availability-time.js';
import { CreateAvailabilityDto } from './dtos/create-availability.dto.js';
import { CreateAvailabilityOverrideDto } from './dtos/create-availability-override.dto.js';

function isCalendarDate(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(0);
  dt.setUTCHours(0, 0, 0, 0);
  dt.setUTCFullYear(year, month - 1, day);
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

@Injectable()
export class TeachersService {
  constructor(private readonly prisma: PrismaService) {}

  getMySubjects(clerkId: string) {
    return this.prisma.teacherSubject.findMany({
      where: { teacherId: clerkId },
      include: { subject: true },
      orderBy: { subject: { name: 'asc' } },
    });
  }

  getMyAvailability(clerkId: string) {
    return this.prisma.teacherAvailability.findMany({
      where: { teacherId: clerkId },
      orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
    });
  }

  private validateAvailabilityWindow(dto: CreateAvailabilityDto) {
    const { weekday, startTime, endTime } = dto;
    const timezone = dto.timezone ?? 'Africa/Accra';

    // The DTO pattern enforces this at the HTTP boundary; repeat it here so
    // internal callers (and any future transport) cannot persist a value the
    // matcher cannot interpret, such as "99:99".
    if (!isValidTime(startTime) || !isValidTime(endTime)) {
      throw new BadRequestException(
        'Start and end times must be HH:MM (24-hour)',
      );
    }
    // Zero-padded HH:MM compares lexicographically, so no parsing needed.
    if (endTime <= startTime) {
      throw new BadRequestException(
        'End time must be after start time (overnight windows are not supported)',
      );
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone });
    } catch {
      throw new BadRequestException(`Unknown timezone: ${timezone}`);
    }
    return { weekday, startTime, endTime, timezone };
  }

  async addMyAvailability(clerkId: string, dto: CreateAvailabilityDto) {
    const window = this.validateAvailabilityWindow(dto);
    const { weekday, startTime, endTime } = window;

    const existing = await this.prisma.teacherAvailability.findMany({
      where: { teacherId: clerkId, weekday },
    });
    const clash = existing.find(
      (existingWindow) =>
        existingWindow.startTime < endTime &&
        startTime < existingWindow.endTime,
    );
    if (clash) {
      throw new ConflictException(
        `Overlaps with existing window ${clash.startTime}–${clash.endTime}`,
      );
    }

    return this.prisma.teacherAvailability.create({
      data: { teacherId: clerkId, ...window },
    });
  }

  /// Atomically replaces the whole weekly schedule. All windows are validated
  /// against each other before anything is deleted, so a rejected save (bad
  /// time or overlap) leaves the existing schedule intact.
  async replaceMyAvailability(
    clerkId: string,
    windows: CreateAvailabilityDto[],
  ) {
    const normalized = windows.map((dto) =>
      this.validateAvailabilityWindow(dto),
    );
    const byDay = new Map<number, typeof normalized>();
    for (const window of normalized) {
      const list = byDay.get(window.weekday) ?? [];
      list.push(window);
      byDay.set(window.weekday, list);
    }
    for (const list of byDay.values()) {
      list.sort((a, b) => a.startTime.localeCompare(b.startTime));
      for (let i = 1; i < list.length; i += 1) {
        const previous = list[i - 1];
        const current = list[i];
        if (current.startTime < previous.endTime) {
          throw new ConflictException(
            `Overlaps with window ${previous.startTime}–${previous.endTime}`,
          );
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.teacherAvailability.deleteMany({
        where: { teacherId: clerkId },
      });
      for (const window of normalized) {
        await tx.teacherAvailability.create({
          data: { teacherId: clerkId, ...window },
        });
      }
      return tx.teacherAvailability.findMany({
        where: { teacherId: clerkId },
        orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
      });
    });
  }

  async removeMyAvailability(clerkId: string, id: string) {
    // Scoped lookup: other teachers' windows read as missing rather than
    // leaking their existence.
    const window = await this.prisma.teacherAvailability.findFirst({
      where: { id, teacherId: clerkId },
    });
    if (!window) {
      throw new NotFoundException(`Availability window ${id} not found`);
    }
    return this.prisma.teacherAvailability.delete({ where: { id } });
  }

  /// Past overrides are deleted on read: the table only ever holds today and
  /// future rows, so teachers never maintain a stale exception pile.
  private purgeExpiredOverrides(clerkId: string) {
    return this.prisma.teacherAvailabilityOverride.deleteMany({
      where: { teacherId: clerkId, date: { lt: overrideCutoff() } },
    });
  }

  async getMyOverrides(clerkId: string) {
    await this.purgeExpiredOverrides(clerkId);
    return this.prisma.teacherAvailabilityOverride.findMany({
      where: { teacherId: clerkId },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    });
  }

  async addMyOverride(clerkId: string, dto: CreateAvailabilityOverrideDto) {
    const { date, startTime, endTime } = dto;
    const timezone = dto.timezone ?? 'Africa/Accra';

    if (!isValidTime(startTime) || !isValidTime(endTime)) {
      throw new BadRequestException(
        'Start and end times must be HH:MM (24-hour)',
      );
    }
    // Zero-padded HH:MM compares lexicographically, so no parsing needed.
    if (endTime <= startTime) {
      throw new BadRequestException(
        'End time must be after start time (overnight overrides are not supported)',
      );
    }
    if (!isCalendarDate(date)) {
      throw new BadRequestException(
        'Date must be a real YYYY-MM-DD calendar date',
      );
    }
    const today = localDateStr(new Date(), timezone);
    if (today === null) {
      throw new BadRequestException(`Unknown timezone: ${timezone}`);
    }
    if (date < today) {
      throw new BadRequestException('Date must be today or later');
    }

    await this.purgeExpiredOverrides(clerkId);
    const existing = await this.prisma.teacherAvailabilityOverride.findMany({
      where: { teacherId: clerkId, date },
    });
    const clash = existing.find(
      (override) =>
        override.startTime < endTime && startTime < override.endTime,
    );
    if (clash) {
      throw new ConflictException(
        `Overlaps with existing ${clash.kind.toLowerCase()} override ${clash.startTime}–${clash.endTime}`,
      );
    }

    return this.prisma.teacherAvailabilityOverride.create({
      data: {
        teacherId: clerkId,
        date,
        startTime,
        endTime,
        timezone,
        kind: dto.kind,
      },
    });
  }

  async removeMyOverride(clerkId: string, id: string) {
    // Scoped lookup: other teachers' overrides read as missing rather than
    // leaking their existence.
    const override = await this.prisma.teacherAvailabilityOverride.findFirst({
      where: { id, teacherId: clerkId },
    });
    if (!override) {
      throw new NotFoundException(`Availability override ${id} not found`);
    }
    return this.prisma.teacherAvailabilityOverride.delete({
      where: { id },
    });
  }

  async setMySubjects(clerkId: string, subjectIds: string[]) {
    // Every ID must reference a real subject: without this check a bogus
    // ID would surface as a raw FK violation instead of a named 400.
    if (subjectIds.length > 0) {
      const found = await this.prisma.subject.findMany({
        where: { id: { in: subjectIds } },
        select: { id: true },
      });
      const known = new Set(found.map((subject) => subject.id));
      const unknown = subjectIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new BadRequestException(
          `Unknown subject IDs: ${unknown.join(', ')}`,
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.teacherSubject.deleteMany({ where: { teacherId: clerkId } });
      if (subjectIds.length > 0) {
        await tx.teacherSubject.createMany({
          data: subjectIds.map((subjectId) => ({
            teacherId: clerkId,
            subjectId,
          })),
        });
      }
      return tx.teacherSubject.findMany({
        where: { teacherId: clerkId },
        include: { subject: true },
        orderBy: { subject: { name: 'asc' } },
      });
    });
  }
}
