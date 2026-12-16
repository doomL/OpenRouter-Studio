import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-session";
import { categorizeModels, type OpenRouterModel } from "@/lib/models";
import { fetchWithRetry, STUDIO_FETCH_MAX_ATTEMPTS } from "@/lib/fetch-with-retry";
import {
  buildAudioCatalog,
  buildImageCatalog,
  buildSpeechCatalog,
  buildTranscriptionCatalog,
  rowsFromModelsResponse,
} from "@/lib/openrouter-modality-catalog";
import {
  enrichVideoModelsWithCapabilities,
  parseVideosModelsApiResponse,
  type VideoGenerationCapabilities,
} from "@/lib/openrouter-video-models";

const COMMON_HEADERS = {
  "HTTP-Referer": "https://openrouter-studio.local",
  "X-Title": "OpenRouter Studio",
};

function openRouterGet(url: string, apiKey: string) {
  return fetchWithRetry(
    url,
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...COMMON_HEADERS,
      },
    },
    { maxAttempts: STUDIO_FETCH_MAX_ATTEMPTS }
  );
}

async function readRows(res: Response | null): Promise<unknown[]> {
  if (!res?.ok) return [];
  try {
    return rowsFromModelsResponse(await res.json());
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  const gate = await requireApiUser();
  if (!gate.ok) return gate.response;

  const apiKey = req.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  try {
    // Default /models is text output only. Image, speech, audio, and transcription
    // catalogs are separate so image-only and TTS models are not dropped.
    const [
      frontendRes,
      videoRes,
      videosMetaRes,
      imageGeneralRes,
      imagesApiRes,
      audioGeneralRes,
      speechGeneralRes,
      speechApiRes,
      transcriptionGeneralRes,
      transcriptionApiRes,
    ] = await Promise.all([
      openRouterGet("https://openrouter.ai/api/v1/models", apiKey),
      openRouterGet("https://openrouter.ai/api/v1/models?output_modalities=video", apiKey).catch(
        () => null
      ),
      fetchWithRetry("https://openrouter.ai/api/v1/videos/models", {
        headers: { ...COMMON_HEADERS },
      }).catch(() => null),
      openRouterGet(
        "https://openrouter.ai/api/v1/models?output_modalities=image",
        apiKey
      ).catch(() => null),
      openRouterGet("https://openrouter.ai/api/v1/images/models", apiKey).catch(() => null),
      openRouterGet(
        "https://openrouter.ai/api/v1/models?output_modalities=audio",
        apiKey
      ).catch(() => null),
      openRouterGet(
        "https://openrouter.ai/api/v1/models?output_modalities=speech",
        apiKey
      ).catch(() => null),
      openRouterGet("https://openrouter.ai/api/v1/audio/speech/models", apiKey).catch(() => null),
      openRouterGet(
        "https://openrouter.ai/api/v1/models?output_modalities=transcription",
        apiKey
      ).catch(() => null),
      openRouterGet("https://openrouter.ai/api/v1/audio/transcriptions/models", apiKey).catch(
        () => null
      ),
    ]);

    if (!frontendRes.ok) {
      const error = await frontendRes.text();
      throw new Error(`OpenRouter API error (${frontendRes.status}): ${error}`);
    }

    const json = await frontendRes.json();
    const rawModels: Record<string, unknown>[] = Array.isArray(json.data || json) ? (json.data || json) : [];
    // v1 models use `id` not `slug`, nest modalities under `architecture`, and have
    // `pricing` at root. Normalize to the shape categorizeModels expects.
    const models = rawModels.map((m) => {
      if (typeof m.slug === "string") return m; // already frontend format (future-proof)
      const arch = m.architecture as Record<string, unknown> | undefined;
      return {
        ...m,
        slug: m.id,
        input_modalities: arch?.input_modalities || [],
        output_modalities: arch?.output_modalities || [],
        endpoint: {
          model_variant_slug: m.id,
          pricing: m.pricing,
        },
      };
    });
    const categorized = categorizeModels(models);

    const [
      imageGeneralRows,
      imagesApiRows,
      audioGeneralRows,
      speechGeneralRows,
      speechApiRows,
      transcriptionGeneralRows,
      transcriptionApiRows,
    ] = await Promise.all([
      readRows(imageGeneralRes),
      readRows(imagesApiRes),
      readRows(audioGeneralRes),
      readRows(speechGeneralRes),
      readRows(speechApiRes),
      readRows(transcriptionGeneralRes),
      readRows(transcriptionApiRes),
    ]);

    if (imageGeneralRows.length > 0 || imagesApiRows.length > 0) {
      categorized.image = buildImageCatalog(imageGeneralRows, imagesApiRows);
    }
    if (audioGeneralRows.length > 0) {
      categorized.audio = buildAudioCatalog(audioGeneralRows);
    }
    if (speechGeneralRows.length > 0 || speechApiRows.length > 0) {
      categorized.speech = buildSpeechCatalog(speechGeneralRows, speechApiRows);
    }
    if (transcriptionGeneralRows.length > 0 || transcriptionApiRows.length > 0) {
      categorized.transcribe = buildTranscriptionCatalog(
        transcriptionGeneralRows,
        transcriptionApiRows,
        rawModels
      );
    }

    let videoCapsById = new Map<string, VideoGenerationCapabilities>();
    if (videosMetaRes?.ok) {
      try {
        const vmJson = await videosMetaRes.json();
        videoCapsById = parseVideosModelsApiResponse(vmJson);
      } catch {
        /* ignore */
      }
    }

    categorized.video = enrichVideoModelsWithCapabilities(categorized.video, videoCapsById);

    // Merge video models from the v1 endpoint (official source)
    if (videoRes?.ok) {
      try {
        const videoJson = await videoRes.json();
        const v1VideoModels = videoJson.data as Record<string, unknown>[] | undefined;
        if (Array.isArray(v1VideoModels)) {
          const existingIds = new Set(categorized.video.map((m) => m.id));
          for (const raw of v1VideoModels) {
            const id = (raw.id as string) || "";
            if (!id || existingIds.has(id)) continue;
            const name = (raw.name as string) || id;
            const pricing = raw.pricing as Record<string, string> | undefined;
            const model: OpenRouterModel = {
              id,
              name,
              description: (raw.description as string) || undefined,
              pricing: pricing
                ? { prompt: pricing.prompt || "0", completion: pricing.completion || "0" }
                : undefined,
              context_length: (raw.context_length as number) || 0,
              output_modalities: ["video"],
            };
            categorized.video.push(
              enrichVideoModelsWithCapabilities([model], videoCapsById)[0]
            );
          }
        }
      } catch {
        // Ignore parse errors — frontend models already provide video entries
      }
    }

    return NextResponse.json(categorized);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
