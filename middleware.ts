import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { edgeAuthConfig } from "@/lib/auth.edge.config";
import { clientIpFromHeaders, loginRateLimit } from "@/lib/ip-rate-limit";

const { auth } = NextAuth(edgeAuthConfig);

export const middleware = auth((req) => {
  const { pathname } = req.nextUrl;
  const isCredentialLogin =
    req.method === "POST" &&
    (pathname === "/api/auth/callback/credentials" || pathname === "/api/auth/signin/credentials");
  if (!isCredentialLogin) return;

  const ip = clientIpFromHeaders(req.headers);
  const limit = loginRateLimit.check(`login:${ip}`);
  if (limit.allowed) return;

  return NextResponse.json(
    { error: "Too many login attempts. Try again later." },
    {
      status: 429,
      headers: { "Retry-After": String(limit.retryAfterSec) },
    }
  );
});

export const config = {
  matcher: [
    "/studio/:path*",
    "/home",
    "/media",
    "/settings",
    "/api/openrouter/:path*",
    "/api/auth/callback/credentials",
    "/api/auth/signin/credentials",
  ],
};
