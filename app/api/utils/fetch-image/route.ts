import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";
import { fetchPublicImage } from "@/lib/safe-image-fetch";
import { SafeFetchError } from "@/lib/ssrf-guard";

export async function POST(req: NextRequest) {
  const gate = await requireApiUser();
  if (!gate.ok) return gate.response;

  try {
    const body = (await req.json()) as { url?: unknown };
    if (!body.url || typeof body.url !== "string") {
      return NextResponse.json({ error: "url required" }, { status: 400 });
    }

    const image = await fetchPublicImage(body.url, req.signal);
    const base64 = image.bytes.toString("base64");
    return NextResponse.json({ base64, mimeType: image.contentType });
  } catch (e) {
    if (e instanceof SafeFetchError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    if (e instanceof Error && e.name === "AbortError") {
      return NextResponse.json({ error: "Image fetch timed out" }, { status: 504 });
    }
    return NextResponse.json({ error: "Failed to fetch image" }, { status: 502 });
  }
}
