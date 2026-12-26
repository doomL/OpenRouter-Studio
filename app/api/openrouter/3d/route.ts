import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";
import {
  getThreeDJob,
  OpenRouter3DError,
  submitThreeDJob,
  type ThreeDSubmitInput,
} from "@/lib/openrouter-3d";
import { resolveImageUrlForOpenRouter } from "@/lib/studio-blob-for-openrouter";

export const maxDuration = 300;

async function resolveThreeDImages(
  body: Record<string, unknown>,
  userId: string
): Promise<ThreeDSubmitInput> {
  const input: ThreeDSubmitInput = {
    model: typeof body.model === "string" ? body.model : "",
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
    image_url: typeof body.image_url === "string" ? body.image_url : undefined,
    output_format:
      typeof body.output_format === "string" ? body.output_format : "glb",
    enable_pbr: typeof body.enable_pbr === "boolean" ? body.enable_pbr : undefined,
    face_count: typeof body.face_count === "number" ? body.face_count : undefined,
    seed: typeof body.seed === "number" ? body.seed : undefined,
  };

  if (input.image_url) {
    input.image_url = await resolveImageUrlForOpenRouter(input.image_url, userId);
  }

  if (Array.isArray(body.images)) {
    const images: NonNullable<ThreeDSubmitInput["images"]> = [];
    for (const item of body.images) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const role = typeof o.role === "string" ? o.role : "";
      const url = typeof o.url === "string" ? o.url : "";
      if (!role || !url) continue;
      images.push({
        role: role as NonNullable<ThreeDSubmitInput["images"]>[number]["role"],
        url: await resolveImageUrlForOpenRouter(url, userId),
      });
    }
    if (images.length > 0) input.images = images;
  }

  return input;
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
    const input = await resolveThreeDImages(body, gate.userId);
    const job = await submitThreeDJob(apiKey, input);
    return NextResponse.json(job, { status: 202 });
  } catch (e) {
    if (e instanceof OpenRouter3DError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const gate = await requireApiUser();
  if (!gate.ok) return gate.response;

  const apiKey = req.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  const jobId = req.nextUrl.searchParams.get("jobId");
  if (!jobId) {
    return NextResponse.json({ error: "jobId required" }, { status: 400 });
  }

  try {
    const job = await getThreeDJob(apiKey, jobId);
    return NextResponse.json(job);
  } catch (e) {
    if (e instanceof OpenRouter3DError) {
      // Match video polling: transient 404/5xx keep the client polling.
      if (e.status === 404 || e.status >= 500) {
        return NextResponse.json({ status: "queued" });
      }
      return NextResponse.json({ error: e.message, status: "failed" }, { status: e.status });
    }
    return NextResponse.json({ status: "queued" });
  }
}
