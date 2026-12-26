import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";
import {
  listThreeDModels,
  modelsWithFallback,
  OpenRouter3DError,
} from "@/lib/openrouter-3d";

export async function GET(req: NextRequest) {
  const gate = await requireApiUser();
  if (!gate.ok) return gate.response;

  const apiKey = req.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  try {
    const models = await listThreeDModels(apiKey);
    return NextResponse.json({
      data: modelsWithFallback(models),
      fallback: models.length === 0,
    });
  } catch (e) {
    if (e instanceof OpenRouter3DError && e.status === 403) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    // Discovery can fail before the key is used; keep the UI usable with the known catalog.
    return NextResponse.json({
      data: modelsWithFallback([]),
      fallback: true,
      warning: e instanceof Error ? e.message : "3D model discovery failed",
    });
  }
}
