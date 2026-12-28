import { Test, TestingModule } from '@nestjs/testing';

import {
  HelpRequestStatus,
  NotificationType,
} from '../generated/prisma/enums.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { UserDeletionService } from './user-deletion.service.js';

describe('UserDeletionService', () => {
  let service: UserDeletionService;
  let tx: {
    helpRequest: {
      findMany: jest.Mock;
      updateMany: jest.Mock;
    };
    mediaUpload: {
      findMany: jest.Mock;
    };
    helpSession: { deleteMany: jest.Mock };
    helpFeedback: { deleteMany: jest.Mock };
    notification: { deleteMany: jest.Mock };
    user: { deleteMany: jest.Mock };
  };
  let storage: { removeMany: jest.Mock };
  let notifications: { notifyRequestCreated: jest.Mock };

  beforeEach(async () => {
    tx = {
      helpRequest: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      mediaUpload: { findMany: jest.fn().mockResolvedValue([]) },
      helpSession: { deleteMany: jest.fn() },
      helpFeedback: { deleteMany: jest.fn() },
      notification: { deleteMany: jest.fn() },
      user: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    storage = { removeMany: jest.fn().mockResolvedValue(undefined) };
    notifications = {
      notifyRequestCreated: jest.fn().mockResolvedValue({
        notified: [],
        suppressed: [],
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserDeletionService,
        {
          provide: PrismaService,
          useValue: {
            $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
              callback(tx),
            ),
          },
        },
        { provide: StorageService, useValue: storage },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(UserDeletionService);
  });

  it('deletes the user and removes their R2 objects', async () => {
    tx.helpRequest.findMany.mockResolvedValue([]);
    tx.mediaUpload.findMany.mockResolvedValue([
      { objectKey: 'staging/user-1/a' },
      { objectKey: 'requests/user-1/b' },
    ]);

    await expect(service.deleteUser('user-1')).resolves.toEqual({
      deleted: true,
    });
    expect(tx.user.deleteMany).toHaveBeenCalledWith({
      where: { id: 'user-1' },
    });
    expect(storage.removeMany).toHaveBeenCalledWith([
      'staging/user-1/a',
      'requests/user-1/b',
    ]);
  });

  it('reopens accepted requests and re-notifies eligible teachers', async () => {
    tx.helpRequest.findMany.mockResolvedValue([
      { id: 'r-1', learnerId: 'learner-1', subjectId: 's-1' },
    ]);

    await expect(service.deleteUser('teacher-1')).resolves.toEqual({
      deleted: true,
    });
    expect(tx.helpSession.deleteMany).toHaveBeenCalledWith({
      where: { requestId: { in: ['r-1'] } },
    });
    expect(tx.helpFeedback.deleteMany).toHaveBeenCalledWith({
      where: { requestId: { in: ['r-1'] } },
    });
    expect(tx.notification.deleteMany).toHaveBeenCalledWith({
      where: {
        requestId: { in: ['r-1'] },
        type: NotificationType.REQUEST_CREATED,
      },
    });
    expect(tx.helpRequest.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['r-1'] } },
      data: { status: HelpRequestStatus.OPEN, teacherId: null },
    });
    expect(notifications.notifyRequestCreated).toHaveBeenCalledWith(
      'r-1',
      's-1',
      'learner-1',
    );
  });

  it('does nothing after the transaction when the user is already gone', async () => {
    tx.user.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.deleteUser('missing')).resolves.toEqual({
      deleted: false,
    });
    expect(storage.removeMany).not.toHaveBeenCalled();
    expect(notifications.notifyRequestCreated).not.toHaveBeenCalled();
  });

  it('does not fail the deletion when storage cleanup throws', async () => {
    tx.helpRequest.findMany.mockResolvedValue([]);
    storage.removeMany.mockRejectedValue(new Error('R2 down'));

    await expect(service.deleteUser('user-1')).resolves.toEqual({
      deleted: true,
    });
  });
});
