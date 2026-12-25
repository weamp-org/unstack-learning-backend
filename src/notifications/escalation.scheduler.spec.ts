import {
  ESCALATION_INTERVAL_MS,
  EscalationScheduler,
} from './escalation.scheduler.js';
import { NotificationsService } from './notifications.service.js';

describe('EscalationScheduler', () => {
  const escalateStaleRequests = jest.fn();
  let scheduler: EscalationScheduler;

  beforeEach(() => {
    jest.clearAllMocks();
    scheduler = new EscalationScheduler({
      escalateStaleRequests,
    } as unknown as NotificationsService);
  });

  afterEach(() => {
    scheduler.onModuleDestroy();
    jest.useRealTimers();
  });

  it('runs the escalation pass', async () => {
    escalateStaleRequests.mockResolvedValue({ escalated: 2 });

    await expect(scheduler.escalateStaleRequests()).resolves.toBeUndefined();
    expect(escalateStaleRequests).toHaveBeenCalledTimes(1);
  });

  it('swallows failures so the interval keeps running', async () => {
    escalateStaleRequests.mockRejectedValue(new Error('db down'));

    await expect(scheduler.escalateStaleRequests()).resolves.toBeUndefined();
    expect(escalateStaleRequests).toHaveBeenCalledTimes(1);
  });

  it('ticks on the interval after bootstrap and stops on destroy', () => {
    jest.useFakeTimers();
    escalateStaleRequests.mockResolvedValue({ escalated: 0 });

    scheduler.onApplicationBootstrap();
    jest.advanceTimersByTime(ESCALATION_INTERVAL_MS);
    expect(escalateStaleRequests).toHaveBeenCalledTimes(1);

    scheduler.onModuleDestroy();
    jest.advanceTimersByTime(ESCALATION_INTERVAL_MS * 2);
    expect(escalateStaleRequests).toHaveBeenCalledTimes(1);
  });
});
