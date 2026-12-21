import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateSubjectDto } from './dtos/create-subject.dto.js';
import { UpdateSubjectDto } from './dtos/update-subject.dto.js';

@Injectable()
export class SubjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateSubjectDto) {
    // The slug is derived server-side so clients can never squat, collide,
    // or smuggle one in (the global ValidationPipe rejects unknown fields).
    // A slug clash with an existing subject raises P2002, translated to 409
    // by GlobalExceptionFilter.
    return this.prisma.subject.create({
      data: { ...dto, slug: slugify(dto.name) },
    });
  }

  async findAll(options?: {
    includeInactive?: boolean;
    clerkId?: string | null;
  }) {
    const { includeInactive = false, clerkId = null } = options ?? {};
    // includeInactive is admin-only; anyone else silently gets the
    // active-only list. The role lookup runs only when the flag is set.
    let showAll = false;
    if (includeInactive && clerkId) {
      const user = await this.prisma.user.findUnique({
        where: { id: clerkId },
        select: { role: true },
      });
      showAll = user?.role === UserRole.ADMIN;
    }
    // This list feeds the help-request form and may be shown publicly, so
    // deactivated subjects stay hidden unless an admin asked for them.
    // Admins reactivate via PATCH /subjects/:id.
    return this.prisma.subject.findMany({
      where: showAll ? undefined : { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string) {
    const subject = await this.prisma.subject.findUnique({ where: { id } });
    if (!subject) throw new NotFoundException(`Subject ${id} not found`);
    return subject;
  }

  update(id: string, dto: UpdateSubjectDto) {
    // The slug is frozen after creation so renames never break links.
    // A missing subject raises P2025, translated to 404 by
    // GlobalExceptionFilter.
    return this.prisma.subject.update({ where: { id }, data: dto });
  }

  /// Records demand for a subject the catalog doesn't have. Deliberately
  /// never creates a Subject: an unsupported subject must not receive
  /// requests or teacher routing. Submitting the same subject twice (however
  /// it's cased or spaced) returns the existing row, so one learner can't
  /// inflate the count.
  async createWish(clerkId: string, rawName: string) {
    const name = collapseWhitespace(rawName);
    if (!name) throw new BadRequestException('Enter a subject name.');
    const normalizedName = name.toLowerCase();
    const supported = await this.findActiveSubject(normalizedName);
    if (supported) {
      throw new ConflictException(
        `"${supported.name}" is already available — choose it from the list.`,
      );
    }
    return this.prisma.subjectWish.upsert({
      where: {
        learnerId_normalizedName: { learnerId: clerkId, normalizedName },
      },
      create: { learnerId: clerkId, name, normalizedName },
      update: {},
    });
  }

  /// Admin demand list: one row per distinct subject, most requested first.
  /// Counts only — never who asked. Wishes that now match an active catalog
  /// subject are hidden so adding the subject clears it off the list.
  async listWishes(): Promise<
    { name: string; count: number; latestAt: Date }[]
  > {
    const [rows, activeSubjects] = await Promise.all([
      this.prisma.subjectWish.findMany({
        select: { name: true, normalizedName: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.subject.findMany({
        where: { isActive: true },
        select: { name: true },
      }),
    ]);
    const supported = new Set(
      activeSubjects.map((subject) => normalizeSubjectName(subject.name)),
    );
    // Newest first, so the first spelling encountered represents the group.
    const groups = new Map<
      string,
      { name: string; count: number; latestAt: Date }
    >();
    for (const row of rows) {
      if (supported.has(row.normalizedName)) continue;
      const group = groups.get(row.normalizedName);
      if (group) {
        group.count += 1;
      } else {
        groups.set(row.normalizedName, {
          name: row.name,
          count: 1,
          latestAt: row.createdAt,
        });
      }
    }
    return [...groups.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    );
  }

  /// Active subject whose normalized name matches, if any. The catalog is
  /// small enough to compare in memory; this keeps whitespace/case variants
  /// aligned with how wishes are normalized.
  private async findActiveSubject(normalizedName: string) {
    const activeSubjects = await this.prisma.subject.findMany({
      where: { isActive: true },
      select: { name: true },
    });
    return activeSubjects.find(
      (subject) => normalizeSubjectName(subject.name) === normalizedName,
    );
  }

  async remove(id: string) {
    // Deletion is refused (P2003 → 400) once teachers or help requests
    // reference the subject — deactivate via PATCH instead.
    await this.findOne(id);
    return this.prisma.subject.delete({ where: { id } });
  }
}

function collapseWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function normalizeSubjectName(value: string): string {
  return collapseWhitespace(value).toLowerCase();
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) {
    throw new BadRequestException(
      'Subject name must contain at least one letter or number',
    );
  }
  return slug;
}
