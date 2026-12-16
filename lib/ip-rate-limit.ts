export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export interface RateLimiter {
  check(key: string, now?: number): RateLimitResult;
  reset(): void;
}

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();

  return {
    check(key: string, now = Date.now()): RateLimitResult {
      const windowStart = now - windowMs;
      const recent = (hits.get(key) ?? []).filter((ts) => ts > windowStart);
      if (recent.length >= limit) {
        const oldest = recent[0] ?? now;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        hits.set(key, recent);
        return { allowed: false, retryAfterSec };
      }
      recent.push(now);
      hits.set(key, recent);
      return { allowed: true, retryAfterSec: 0 };
    },
    reset() {
      hits.clear();
    },
  };
}

/** 5 registration attempts per IP per 15 minutes. */
export const REGISTER_RATE_LIMIT = { limit: 5, windowMs: 15 * 60 * 1000 };
export const registerRateLimit = createRateLimiter(
  REGISTER_RATE_LIMIT.limit,
  REGISTER_RATE_LIMIT.windowMs
);

/** 10 credential login attempts per IP per 15 minutes. */
export const LOGIN_RATE_LIMIT = { limit: 10, windowMs: 15 * 60 * 1000 };
export const loginRateLimit = createRateLimiter(LOGIN_RATE_LIMIT.limit, LOGIN_RATE_LIMIT.windowMs);

/**
 * Client IP behind Nginx Proxy Manager: the first X-Forwarded-For hop, then X-Real-IP.
 */
export function clientIpFromHeaders(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}
