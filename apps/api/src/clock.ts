/**
 * The distribution engine never reads the system time itself. Production passes the
 * system clock; tests pass a manual one and move it, so "the window closes after 30 s"
 * is checked in milliseconds and gives the same answer on every run.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export class ManualClock implements Clock {
  constructor(private instant: number = Date.UTC(2026, 10, 28, 15, 0, 0)) {}

  now(): Date {
    return new Date(this.instant);
  }

  advance(ms: number): void {
    this.instant += ms;
  }
}
