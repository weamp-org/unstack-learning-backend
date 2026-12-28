import {
  MEDIA_CLEANUP_INTERVAL_MS,
  MediaCleanupScheduler,
} from './media-cleanup.scheduler.js';
import { MediaService } from './media.service.js';

describe('MediaCleanupScheduler', () => {
  const cleanupAbandonedUploads = jest.fn();
  let scheduler: MediaCleanupScheduler;
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    scheduler = new MediaCleanupScheduler({
      cleanupAbandonedUploads,
    } as unknown as MediaService);
    logSpy = jest
      .spyOn(scheduler['logger'], 'log')
      .mockImplementation(() => {});
    errorSpy = jest
      .spyOn(scheduler['logger'], 'error')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    scheduler.onModuleDestroy();
    jest.useRealTimers();
  });

  it('runs the cleanup pass and logs how many rows were removed', async () => {
    cleanupAbandonedUploads.mockResolvedValue({ removed: 3 });

    await expect(scheduler.cleanupAbandonedUploads()).resolves.toBeUndefined();
    expect(cleanupAbandonedUploads).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith('Removed 3 abandoned upload(s)');
  });

  it('stays quiet when there is nothing to remove', async () => {
    cleanupAbandonedUploads.mockResolvedValue({ removed: 0 });

    await scheduler.cleanupAbandonedUploads();

    expect(logSpy).not.toHaveBeenCalled();
  });

  it('swallows failures so the interval keeps running', async () => {
    cleanupAbandonedUploads.mockRejectedValue(new Error('db down'));

    await expect(scheduler.cleanupAbandonedUploads()).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
  });

  it('ticks on the interval after bootstrap and stops on destroy', () => {
    jest.useFakeTimers();
    cleanupAbandonedUploads.mockResolvedValue({ removed: 0 });

    scheduler.onApplicationBootstrap();
    expect(cleanupAbandonedUploads).not.toHaveBeenCalled();

    jest.advanceTimersByTime(MEDIA_CLEANUP_INTERVAL_MS);
    expect(cleanupAbandonedUploads).toHaveBeenCalledTimes(1);

    scheduler.onModuleDestroy();
    jest.advanceTimersByTime(MEDIA_CLEANUP_INTERVAL_MS * 2);
    expect(cleanupAbandonedUploads).toHaveBeenCalledTimes(1);
  });
});
