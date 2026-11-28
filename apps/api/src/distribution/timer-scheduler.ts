import type { Scheduler } from './service';

/**
 * Wakes the sweeper when something is due. A timer is only a hint: the deadline lives
 * in the database, the sweeper re-checks it, and a periodic sweep catches anything a
 * lost timer (or a restart) would have missed.
 */
export class TimerScheduler implements Scheduler {
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(private readonly wake: () => void) {}

  wakeAt(at: Date): void {
    const delay = Math.max(0, at.getTime() - Date.now()) + 5;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.wake();
    }, delay);
    this.timers.add(timer);
  }

  stop(): void {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
  }
}
