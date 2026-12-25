import { Test, TestingModule } from '@nestjs/testing';

import { BadRequestException } from '@nestjs/common';

import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../generated/prisma/enums.js';

describe('UsersService', () => {
  let service: UsersService;
  let prisma: {
    user: {
      update: jest.Mock;
      findUnique: jest.Mock;
      findMany: jest.Mock;
    };
    teacherSubject: {
      deleteMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    const mock = {
      user: {
        update: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      teacherSubject: {
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    mock.$transaction.mockImplementation(
      (callback: (tx: typeof mock) => unknown) => callback(mock),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: PrismaService,
          useValue: mock,
        },
      ],
    }).compile();

    service = module.get(UsersService);
    prisma = module.get(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findMe', () => {
    it('returns the user record when found', async () => {
      const user = {
        id: 'clerk_123',
        email: 'john@example.com',
        name: 'John Doe',
        role: UserRole.STUDENT,
      };
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(service.findMe('clerk_123')).resolves.toEqual(user);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'clerk_123' },
        omit: { clerkSyncedAt: true },
      });
    });

    it('throws 404 when missing', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.findMe('missing')).rejects.toThrow(
        'User missing not found',
      );
    });
  });

  describe('findAll', () => {
    it('lists newest users first, capped at 50, without filters', async () => {
      const users = [{ id: 'clerk_123' }];
      prisma.user.findMany.mockResolvedValue(users);

      await expect(service.findAll({})).resolves.toEqual(users);
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {},
        orderBy: { createdAt: 'desc' },
        take: 50,
        omit: { clerkSyncedAt: true },
      });
    });

    it('filters by search text across name and email', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      await service.findAll({ q: 'ama' });
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          OR: [
            { name: { contains: 'ama', mode: 'insensitive' } },
            { email: { contains: 'ama', mode: 'insensitive' } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
        omit: { clerkSyncedAt: true },
      });
    });

    it('filters by role', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      await service.findAll({ role: UserRole.TEACHER });
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: { role: UserRole.TEACHER },
        orderBy: { createdAt: 'desc' },
        take: 50,
        omit: { clerkSyncedAt: true },
      });
    });

    it('combines search text and role', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      await service.findAll({ q: 'ama', role: UserRole.STUDENT });
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          role: UserRole.STUDENT,
          OR: [
            { name: { contains: 'ama', mode: 'insensitive' } },
            { email: { contains: 'ama', mode: 'insensitive' } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
        omit: { clerkSyncedAt: true },
      });
    });
  });

  describe('updateProfile', () => {
    it('stores a trimmed bio', async () => {
      const updated = { id: 'clerk_123', bio: 'I teach calculus.' };
      prisma.user.update.mockResolvedValue(updated);

      const result = await service.updateProfile('clerk_123', {
        bio: '  I teach calculus.  ',
      });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'clerk_123' },
        data: { bio: 'I teach calculus.' },
        omit: { clerkSyncedAt: true },
      });
      expect(result).toEqual(updated);
    });

    it('stores a trimmed school and leaves other fields untouched', async () => {
      prisma.user.update.mockResolvedValue({
        id: 'clerk_123',
        school: 'Achimota School',
      });

      await service.updateProfile('clerk_123', {
        school: '  Achimota School ',
      });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'clerk_123' },
        data: { school: 'Achimota School' },
        omit: { clerkSyncedAt: true },
      });
    });

    it('stores null when a field is blank', async () => {
      prisma.user.update.mockResolvedValue({ id: 'clerk_123', bio: null });

      await service.updateProfile('clerk_123', { bio: '   ' });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'clerk_123' },
        data: { bio: null },
        omit: { clerkSyncedAt: true },
      });
    });

    it('rejects an empty update', async () => {
      await expect(service.updateProfile('clerk_123', {})).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('updateRole', () => {
    it('calls prisma.user.update with id and role', async () => {
      const updated = {
        id: 'clerk_123',
        email: 'john@example.com',
        name: 'John Doe',
        role: UserRole.TEACHER,
      };
      prisma.user.update.mockResolvedValue(updated);

      const result = await service.updateRole('clerk_123', UserRole.TEACHER);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'clerk_123' },
        data: { role: UserRole.TEACHER },
        omit: { clerkSyncedAt: true },
      });
      expect(prisma.teacherSubject.deleteMany).not.toHaveBeenCalled();
      expect(result).toEqual(updated);
    });

    it('clears teachable subjects when demoted to STUDENT', async () => {
      const updated = { id: 'clerk_123', role: UserRole.STUDENT };
      prisma.user.update.mockResolvedValue(updated);

      await expect(
        service.updateRole('clerk_123', UserRole.STUDENT),
      ).resolves.toEqual(updated);
      expect(prisma.teacherSubject.deleteMany).toHaveBeenCalledWith({
        where: { teacherId: 'clerk_123' },
      });
    });
  });
});
