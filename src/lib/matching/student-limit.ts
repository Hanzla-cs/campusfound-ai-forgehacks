import { ProviderRateLimiter } from "../../features/matching/rate-limit";

/** A photo search makes up to four provider calls, so ten an hour is a fifth of the shared hourly budget. */
const WINDOWS = [{ maxCalls: 3, windowMs: 60_000 }, { maxCalls: 10, windowMs: 3_600_000 }];
const MAX_TRACKED = 1_000;

/** AI searches per student. Held in memory per server instance, so it limits one student's share, not total spending. */
export class StudentSearchLimit {
  private readonly students = new Map<string, ProviderRateLimiter>();
  constructor(private readonly now: () => number = Date.now) {}

  /** Counts one search, or returns false when this student has to wait. */
  allow(studentId: string): boolean {
    let limiter = this.students.get(studentId);
    if (!limiter) {
      if (this.students.size >= MAX_TRACKED) {
        for (const [id, known] of this.students) if (!known.recentCalls()) this.students.delete(id);
        if (this.students.size >= MAX_TRACKED) return false;
      }
      limiter = new ProviderRateLimiter({ windows: WINDOWS, now: this.now });
      this.students.set(studentId, limiter);
    }
    return limiter.tryAcquire();
  }
}
