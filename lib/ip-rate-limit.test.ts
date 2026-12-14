import assert from "node:assert/strict";
import test from "node:test";
import {
  LOGIN_RATE_LIMIT,
  REGISTER_RATE_LIMIT,
  clientIpFromHeaders,
  createRateLimiter,
} from "./ip-rate-limit";

const WINDOW_MS = 15 * 60 * 1000;

test("register rate limit allows 5 attempts per IP per 15 minutes then returns retry-after", () => {
  assert.equal(REGISTER_RATE_LIMIT.limit, 5);
  assert.equal(REGISTER_RATE_LIMIT.windowMs, WINDOW_MS);

  const limiter = createRateLimiter(REGISTER_RATE_LIMIT.limit, REGISTER_RATE_LIMIT.windowMs);
  const start = 1_700_000_000_000;
  for (let i = 0; i < 5; i++) {
    assert.equal(limiter.check("203.0.113.8", start + i).allowed, true);
  }
  const denied = limiter.check("203.0.113.8", start + 5_000);
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterSec, Math.ceil((WINDOW_MS - 5_000) / 1000));

  assert.equal(limiter.check("203.0.113.9", start + 5_000).allowed, true);

  const afterWindow = limiter.check("203.0.113.8", start + WINDOW_MS + 1);
  assert.equal(afterWindow.allowed, true);
});

test("login rate limit is 10 attempts per 15 minutes", () => {
  assert.equal(LOGIN_RATE_LIMIT.limit, 10);
  assert.equal(LOGIN_RATE_LIMIT.windowMs, WINDOW_MS);
  const limiter = createRateLimiter(LOGIN_RATE_LIMIT.limit, LOGIN_RATE_LIMIT.windowMs);
  const now = 50_000;
  for (let i = 0; i < 10; i++) assert.equal(limiter.check("10.0.0.1", now).allowed, true);
  const denied = limiter.check("10.0.0.1", now);
  assert.equal(denied.allowed, false);
  assert.ok(denied.retryAfterSec >= 1);
});

test("client IP prefers the first X-Forwarded-For entry, then X-Real-IP", () => {
  const headers = (values: Record<string, string>) => ({
    get(name: string) {
      return values[name.toLowerCase()] ?? null;
    },
  });
  assert.equal(
    clientIpFromHeaders(headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.8" })),
    "203.0.113.5"
  );
  assert.equal(clientIpFromHeaders(headers({ "x-real-ip": "198.51.100.20" })), "198.51.100.20");
  assert.equal(clientIpFromHeaders(headers({})), "unknown");
});
