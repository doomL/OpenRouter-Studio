import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";
import { requestOpenRouterSpeech } from "@/lib/openrouter-speech-fetch";

export const maxDuration = 300;

function textFromBody(body: Record<string, unknown>): string {
  if (typeof body.input === "string" && body.input.trim()) return body.input.trim();
  const messages = body.messages;
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || typeof message !== "object") continue;
    if ((message as { role?: string }).role !== "user") continue;
    const content = (message as { content?: unknown }).content;
    if (typeof content === "string" && content.trim()) return content.trim();
  }
  return "";
}

export async function POST(req: NextRequest) {
  const gate = await requireApiUser();
  if (!gate.ok) return gate.response;

  const apiKey = req.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const model = typeof body.model === "string" ? body.model : "";
    const voice = typeof body.voice === "string" ? body.voice : undefined;
    const requestedFormat =
      typeof body.response_format === "string" ? body.response_format : undefined;
    const allowedFormats = Array.isArray(body.allowedFormats)
      ? body.allowedFormats.filter((x): x is string => typeof x === "string")
      : [];

    const result = await requestOpenRouterSpeech(apiKey, {
      model,
      text: textFromBody(body),
      voice,
      requestedFormat,
      allowedFormats,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({
      audioDataUrl: result.audioDataUrl,
      format: result.format,
      requestedFormat: requestedFormat ?? result.format,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
