import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";

// Stream video directly from OpenRouter — no buffering in memory.
// Supports Range requests so the browser can seek without re-downloading.
// The API key is accepted only from the x-api-key header. Query-string keys
// are rejected so they cannot be written into proxy access logs.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireApiUser();
  if (!gate.ok) return gate.response;

  if (req.nextUrl.searchParams.has("key")) {
    return NextResponse.json(
      { error: "API key must be sent in the x-api-key header" },
      { status: 400 }
    );
  }

  const apiKey = req.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  const jobId = req.nextUrl.searchParams.get("jobId");
  const index = req.nextUrl.searchParams.get("index") || "0";
  if (!jobId) {
    return NextResponse.json({ error: "jobId required" }, { status: 400 });
  }

  const upstreamUrl = `https://openrouter.ai/api/v1/videos/${encodeURIComponent(jobId)}/content?index=${encodeURIComponent(index)}`;

  const upstreamHeaders: HeadersInit = {
    Authorization: `Bearer ${apiKey}`,
  };

  const rangeHeader = req.headers.get("range");
  if (rangeHeader) {
    upstreamHeaders["Range"] = rangeHeader;
  }

  try {
    const res = await fetch(upstreamUrl, {
      headers: upstreamHeaders,
      signal: req.signal,
    });

    if (!res.ok && res.status !== 206) {
      const err = await res.text();
      return NextResponse.json({ error: err }, { status: res.status });
    }

    const responseHeaders: HeadersInit = {
      "Content-Type": res.headers.get("Content-Type") || "video/mp4",
      "Cache-Control": "private, max-age=3600",
      "Accept-Ranges": "bytes",
    };

    const contentLength = res.headers.get("Content-Length");
    if (contentLength) responseHeaders["Content-Length"] = contentLength;

    const contentRange = res.headers.get("Content-Range");
    if (contentRange) responseHeaders["Content-Range"] = contentRange;

    return new NextResponse(res.body, {
      status: res.status,
      headers: responseHeaders,
    });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") return new NextResponse(null, { status: 499 });
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
