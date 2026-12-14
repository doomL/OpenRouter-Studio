import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";
import { fetchFromOpenRouter } from "@/lib/openrouter";
import { normalizeVisionImageUrlsInBody } from "@/lib/openrouter-normalize-vision-urls";

export async function POST(req: NextRequest) {
  const gate = await requireApiUser();
  if (!gate.ok) return gate.response;

  const apiKey = req.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const userId = gate.userId;

    try {
      await normalizeVisionImageUrlsInBody(body, userId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to resolve vision image URLs";
      return NextResponse.json({ error: { message: msg } }, { status: 400 });
    }

    const res = await fetchFromOpenRouter("/v1/chat/completions", apiKey, {
      method: "POST",
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
