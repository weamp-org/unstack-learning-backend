import { Test, TestingModule } from '@nestjs/testing';

import { PrismaService } from '../prisma/prisma.service.js';
import { SubjectsService } from './subjects.service.js';

const mockPrismaService = {
  subject: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
  subjectWish: {
    upsert: jest.fn(),
    findMany: jest.fn(),
  },
};

describe('SubjectsService', () => {
  let service: SubjectsService;
  let prisma: typeof mockPrismaService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubjectsService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<SubjectsService>(SubjectsService);
    prisma = module.get(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    it('derives the slug from the name', async () => {
      const created = {
        id: '1',
        name: 'Mathematics',
        slug: 'mathematics',
        description: null,
        isActive: true,
      };
      prisma.subject.create.mockResolvedValue(created);

      await expect(service.create({ name: 'Mathematics' })).resolves.toEqual(
        created,
      );
      expect(prisma.subject.create).toHaveBeenCalledWith({
        data: { name: 'Mathematics', slug: 'mathematics' },
      });
    });

    it('normalizes names into URL-safe slugs', async () => {
      prisma.subject.create.mockResolvedValue({});
      await service.create({ name: '  Computer Science & IT!  ' });
      expect(prisma.subject.create).toHaveBeenCalledWith({
        data: {
          name: '  Computer Science & IT!  ',
          slug: 'computer-science-it',
        },
      });
    });

    it('rejects names with no slugable characters', async () => {
      await expect(service.create({ name: '!!!' })).rejects.toThrow(
        'Subject name must contain at least one letter or number',
      );
      expect(prisma.subject.create).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('returns active subjects ordered by name by default', async () => {
      const subjects = [{ id: '1', name: 'Mathematics' }];
      prisma.subject.findMany.mockResolvedValue(subjects);

      await expect(service.findAll()).resolves.toEqual(subjects);
      expect(prisma.subject.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      });
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('includes inactive subjects for admins requesting them', async () => {
      const subjects = [{ id: '1', name: 'Mathematics' }];
      prisma.user.findUnique.mockResolvedValue({ role: 'ADMIN' });
      prisma.subject.findMany.mockResolvedValue(subjects);

      await expect(
        service.findAll({ includeInactive: true, clerkId: 'admin-1' }),
      ).resolves.toEqual(subjects);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'admin-1' },
        select: { role: true },
      });
      expect(prisma.subject.findMany).toHaveBeenCalledWith({
        where: undefined,
        orderBy: { name: 'asc' },
      });
    });

    it('ignores includeInactive for non-admins', async () => {
      prisma.user.findUnique.mockResolvedValue({ role: 'STUDENT' });
      prisma.subject.findMany.mockResolvedValue([]);

      await service.findAll({ includeInactive: true, clerkId: 'user-1' });
      expect(prisma.subject.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      });
    });

    it('ignores includeInactive without a signed-in caller', async () => {
      prisma.subject.findMany.mockResolvedValue([]);

      await service.findAll({ includeInactive: true, clerkId: null });
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.subject.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      });
    });
  });

  describe('findOne', () => {
    it('returns the subject when found', async () => {
      const subject = { id: '1', name: 'Mathematics' };
      prisma.subject.findUnique.mockResolvedValue(subject);

      await expect(service.findOne('1')).resolves.toEqual(subject);
    });

    it('throws 404 when missing', async () => {
      prisma.subject.findUnique.mockResolvedValue(null);

      await expect(service.findOne('missing')).rejects.toThrow(
        'Subject missing not found',
      );
    });
  });

  describe('update', () => {
    it('passes data through without touching the slug', async () => {
      const updated = { id: '1', name: 'Maths', slug: 'mathematics' };
      prisma.subject.update.mockResolvedValue(updated);

      await expect(
        service.update('1', { name: 'Maths', isActive: false }),
      ).resolves.toEqual(updated);
      expect(prisma.subject.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { name: 'Maths', isActive: false },
      });
    });
  });

  describe('createWish', () => {
    it('trims, collapses whitespace, and upserts by normalized name', async () => {
      const wish = {
        id: 'w-1',
        learnerId: 'learner-1',
        name: 'Further Mathematics',
        normalizedName: 'further mathematics',
      };
      prisma.subject.findMany.mockResolvedValue([{ name: 'Mathematics' }]);
      prisma.subjectWish.upsert.mockResolvedValue(wish);

      await expect(
        service.createWish('learner-1', '  Further   Mathematics '),
      ).resolves.toEqual(wish);
      expect(prisma.subjectWish.upsert).toHaveBeenCalledWith({
        where: {
          learnerId_normalizedName: {
            learnerId: 'learner-1',
            normalizedName: 'further mathematics',
          },
        },
        create: {
          learnerId: 'learner-1',
          name: 'Further Mathematics',
          normalizedName: 'further mathematics',
        },
        update: {},
      });
    });

    it('rejects a subject that is already active in the catalog', async () => {
      prisma.subject.findMany.mockResolvedValue([{ name: 'Mathematics' }]);

      await expect(
        service.createWish('learner-1', '  MATHEMATICS '),
      ).rejects.toThrow(
        '"Mathematics" is already available — choose it from the list.',
      );
      expect(prisma.subjectWish.upsert).not.toHaveBeenCalled();
      expect(prisma.subject.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        select: { name: true },
      });
    });

    it('rejects blank names before querying the catalog', async () => {
      await expect(service.createWish('learner-1', '   ')).rejects.toThrow(
        'Enter a subject name.',
      );
      expect(prisma.subject.findMany).not.toHaveBeenCalled();
      expect(prisma.subjectWish.upsert).not.toHaveBeenCalled();
    });
  });

  describe('listWishes', () => {
    it('groups case and whitespace variants and sorts by count', async () => {
      prisma.subject.findMany.mockResolvedValue([]);
      prisma.subjectWish.findMany.mockResolvedValue([
        {
          name: 'further  maths',
          normalizedName: 'further maths',
          createdAt: new Date('2026-03-04'),
        },
        {
          name: 'Economics',
          normalizedName: 'economics',
          createdAt: new Date('2026-03-02'),
        },
        {
          name: 'Further Maths',
          normalizedName: 'further maths',
          createdAt: new Date('2026-03-01'),
        },
      ]);

      await expect(service.listWishes()).resolves.toEqual([
        {
          name: 'further  maths',
          count: 2,
          latestAt: new Date('2026-03-04'),
        },
        {
          name: 'Economics',
          count: 1,
          latestAt: new Date('2026-03-02'),
        },
      ]);
      expect(prisma.subjectWish.findMany).toHaveBeenCalledWith({
        select: { name: true, normalizedName: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      });
      expect(prisma.subject.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        select: { name: true },
      });
    });

    it('hides wishes that now match an active catalog subject', async () => {
      prisma.subject.findMany.mockResolvedValue([
        { name: 'Mathematics' },
        { name: 'Further Maths' },
      ]);
      prisma.subjectWish.findMany.mockResolvedValue([
        {
          name: 'mathematics',
          normalizedName: 'mathematics',
          createdAt: new Date('2026-03-04'),
        },
        {
          name: 'Further  Maths',
          normalizedName: 'further maths',
          createdAt: new Date('2026-03-03'),
        },
        {
          name: 'Economics',
          normalizedName: 'economics',
          createdAt: new Date('2026-03-02'),
        },
      ]);

      await expect(service.listWishes()).resolves.toEqual([
        {
          name: 'Economics',
          count: 1,
          latestAt: new Date('2026-03-02'),
        },
      ]);
    });
  });

  describe('remove', () => {
    it('checks existence before deleting', async () => {
      const subject = { id: '1', name: 'Mathematics' };
      prisma.subject.findUnique.mockResolvedValue(subject);
      prisma.subject.delete.mockResolvedValue(subject);

      await expect(service.remove('1')).resolves.toEqual(subject);
      expect(prisma.subject.delete).toHaveBeenCalledWith({
        where: { id: '1' },
      });
    });

    it('throws 404 when missing instead of deleting', async () => {
      prisma.subject.findUnique.mockResolvedValue(null);

      await expect(service.remove('missing')).rejects.toThrow(
        'Subject missing not found',
      );
      expect(prisma.subject.delete).not.toHaveBeenCalled();
    });
  });
});
