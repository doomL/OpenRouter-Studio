import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { clientIpFromHeaders, registerRateLimit } from "@/lib/ip-rate-limit";
import {
  PASSWORD_MIN_LENGTH,
  honeypotTripped,
  normalizeRegisterEmail,
  normalizeRegisterName,
  validateRegisterPassword,
} from "@/lib/register-validation";

export async function POST(req: NextRequest) {
  const ip = clientIpFromHeaders(req.headers);
  const limit = registerRateLimit.check(`register:${ip}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many registration attempts. Try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSec) },
      }
    );
  }

  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;

    if (honeypotTripped(record)) {
      return NextResponse.json({ error: "Registration failed" }, { status: 400 });
    }

    const email = normalizeRegisterEmail(record.email);
    if (!email) {
      return NextResponse.json({ error: "A valid email is required" }, { status: 400 });
    }

    if (typeof record.password === "string" && record.password.length > 0 && record.password.length < PASSWORD_MIN_LENGTH) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters" },
        { status: 400 }
      );
    }
    const password = validateRegisterPassword(record.password);
    if (!password) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters and at most 200 characters" },
        { status: 400 }
      );
    }

    const name = normalizeRegisterName(record.name);
    if (name === "invalid") {
      return NextResponse.json({ error: "Name is invalid" }, { status: 400 });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      );
    }

    const hashed = await bcrypt.hash(password, 12);
    const trialEndsAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const user = await prisma.user.create({
      data: { name, email, password: hashed, trialEndsAt },
    });

    return NextResponse.json({ id: user.id, email: user.email }, { status: 201 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
