import { Injectable } from '@nestjs/common';

const WINDOW_MS = 60_000;
const MAX_CALLS_PER_WINDOW = 60;

/** Caps tool calls per connection, so a looping client cannot hammer the database. */
@Injectable()
export class McpRateLimiter {
  private readonly windows = new Map<string, { startedAt: number; count: number }>();

  allow(grantId: string, now = Date.now()): boolean {
    const current = this.windows.get(grantId);
    if (!current || now - current.startedAt >= WINDOW_MS) {
      this.windows.set(grantId, { startedAt: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= MAX_CALLS_PER_WINDOW;
  }
}
