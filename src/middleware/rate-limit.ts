import type { NextFunction, Request, Response } from 'express';
import { ipKey, RateLimiter } from '../lib/rate-limiter.ts';

/** Limits one route per visitor. The count belongs to the route, so spelling its address differently doesn't start a new one. */
export function rateLimit(max: number, windowMs: number) {
  const limiter = new RateLimiter(max, windowMs);
  return (req: Request, res: Response, next: NextFunction) => {
    const key = ipKey(req.ip);
    const wait = limiter.waitSeconds(key);
    if (wait > 0) {
      res.set('Retry-After', String(wait)).status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    limiter.record(key);
    next();
  };
}

const WINDOW_MS = 15 * 60_000;

/** Stops guessing of the admin passcode: per visitor, and in total for someone who guesses from many addresses. */
export class PasscodeGuard {
  private readonly perVisitor: RateLimiter;
  private readonly total: RateLimiter;

  constructor(now: () => number = Date.now) {
    this.perVisitor = new RateLimiter(10, WINDOW_MS, now);
    this.total = new RateLimiter(100, WINDOW_MS, now);
  }

  /** Call before checking the passcode, so that parallel guesses can't slip past. Returns the minutes to wait, or 0. */
  attempt(ip: string | undefined): number {
    const key = ipKey(ip);
    const wait = Math.max(this.perVisitor.waitSeconds(key), this.total.waitSeconds('all'));
    if (wait > 0) return Math.ceil(wait / 60);
    this.perVisitor.record(key);
    this.total.record('all');
    return 0;
  }

  succeeded(ip: string | undefined): void {
    this.perVisitor.clear(ipKey(ip));
  }

  /** True once a visitor has no tries left. Asked right after a wrong try, it is true only for the last one. */
  isLocked(ip: string | undefined): boolean {
    return this.perVisitor.waitSeconds(ipKey(ip)) > 0;
  }
}
