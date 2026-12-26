import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";
import {
  contentUrlForJob,
  downloadThreeDGlb,
  getThreeDJob,
  OpenRouter3DError,
} from "@/lib/openrouter-3d";
import { persistStudioGlbBuffer } from "@/lib/studio-persist-glb";
import { studioBlobFetchUrl } from "@/lib/studio-node-media-url";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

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
  if (!jobId) {
    return NextResponse.json({ error: "jobId required" }, { status: 400 });
  }

  const persist = req.nextUrl.searchParams.get("persist") === "1";

  try {
    const job = await getThreeDJob(apiKey, jobId);
    if (job.status === "failed") {
      return NextResponse.json(
        { error: job.error || "3D generation failed" },
        { status: 502 }
      );
    }
    if (job.status === "expired") {
      return NextResponse.json(
        { error: job.error || "3D artifact expired" },
        { status: 410 }
      );
    }
    if (job.status !== "completed") {
      return NextResponse.json(
        { error: "3D job is not completed yet", status: job.status },
        { status: 409 }
      );
    }

    const contentUrl = contentUrlForJob(job, jobId);
    const file = await downloadThreeDGlb(apiKey, contentUrl);

    if (persist) {
      const blobId = await persistStudioGlbBuffer(gate.userId, file.buffer, {
        sourceNodeId: req.nextUrl.searchParams.get("nodeId") || undefined,
        sourceNodeType: "threeDGen",
        sourceNodeLabel: "3D Generation",
      });
      if (blobId) {
        return NextResponse.json({
          blobId,
          url: studioBlobFetchUrl(blobId),
          mimeType: "model/gltf-binary",
          byteSize: file.buffer.length,
        });
      }
    }

    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        "Content-Type": "model/gltf-binary",
        "Content-Length": String(file.buffer.length),
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": `attachment; filename="${jobId}.glb"`,
      },
    });
  } catch (e) {
    if (e instanceof OpenRouter3DError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
