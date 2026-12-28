import net from 'node:net';

/** Allows `max` hits per key in any `windowMs` stretch of time. Kept in memory, for a single server. */
export class RateLimiter {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly hits = new Map<string, number[]>();

  constructor(max: number, windowMs: number, now: () => number = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
  }

  private recent(key: string): number[] {
    return (this.hits.get(key) ?? []).filter((at) => at > this.now() - this.windowMs);
  }

  /** Seconds until the next hit is allowed, or 0 when it is allowed now. */
  waitSeconds(key: string): number {
    const recent = this.recent(key);
    if (recent.length < this.max) return 0;
    return Math.max(1, Math.ceil((recent[recent.length - this.max] + this.windowMs - this.now()) / 1000));
  }

  record(key: string): void {
    this.hits.set(key, [...this.recent(key), this.now()]);
    if (this.hits.size > 5000) {
      for (const k of this.hits.keys()) if (this.recent(k).length === 0) this.hits.delete(k);
    }
  }

  clear(key: string): void {
    this.hits.delete(key);
  }
}

/** One key per visitor. An IPv6 line owns a whole /64 block, so the block is counted, not the single address. */
export function ipKey(ip: string | undefined): string {
  const address = (ip || 'unknown').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!net.isIPv6(address)) return address;
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return groups.slice(0, 4).join(':');
}
