import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fetchFromOpenRouter } from "@/lib/openrouter";
import { extractGeneratedImageUrl } from "@/lib/openrouter-image-response";
import {
  buildImagesApiPayload,
  dataUrlFromImagesApiImage,
  parseImagesApiImages,
} from "@/lib/openrouter-images-api";
import {
  refUrlsNeedStudioAuth,
  resolveImageUrlForOpenRouter,
} from "@/lib/studio-blob-for-openrouter";

/** Platforms that honor this (e.g. Vercel) won’t kill the function mid-generation. */
export const maxDuration = 300;

async function inlineRemoteImage(imageUrl: string): Promise<string> {
  if (!imageUrl.startsWith("http://") && !imageUrl.startsWith("https://")) return imageUrl;
  try {
    const imgRes = await fetch(imageUrl);
    if (!imgRes.ok) return imageUrl;
    const contentType = (imgRes.headers.get("content-type") || "image/png").split(";")[0].trim();
    const buf = await imgRes.arrayBuffer();
    return `data:${contentType};base64,${Buffer.from(buf).toString("base64")}`;
  } catch {
    return imageUrl;
  }
}

export async function POST(req: NextRequest) {
  const apiKey = req.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  try {
    const body = await req.json();

    // OpenRouter image generation uses /v1/chat/completions with modalities
    // NOT /v1/images/generations (that endpoint doesn't exist)
    const {
      model,
      prompt,
      image,
      images: imagesFromBody,
      aspect_ratio,
      image_size,
      font_inputs,
      super_resolution_references,
      mode,
      modalities: modalitiesFromBody,
    } = body;

    const refUrls: string[] = [];
    if (Array.isArray(imagesFromBody)) {
      for (const u of imagesFromBody) {
        if (typeof u === "string" && u.length > 0) refUrls.push(u);
      }
    } else if (typeof image === "string" && image.length > 0) {
      refUrls.push(image);
    }

    const fontPairsRaw = Array.isArray(font_inputs)
      ? font_inputs
          .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
          .map((x) => ({
            font_url: typeof x.font_url === "string" ? x.font_url.trim() : "",
            text: typeof x.text === "string" ? x.text.trim() : "",
          }))
          .filter((x) => x.font_url.length > 0 && x.text.length > 0)
          .slice(0, 2)
      : [];

    const superResUrlsRaw = Array.isArray(super_resolution_references)
      ? super_resolution_references
          .filter((x): x is string => typeof x === "string")
          .map((x) => x.trim())
          .filter((x) => x.length > 0)
          .slice(0, 4)
      : [];

    const allUrlsForBlobAuth = [
      ...refUrls,
      ...fontPairsRaw.map((f) => f.font_url),
      ...superResUrlsRaw,
    ];

    const session = await auth();
    const userId = session?.user?.id;

    if (refUrlsNeedStudioAuth(allUrlsForBlobAuth) && !userId) {
      return NextResponse.json(
        {
          error:
            "Sign in is required to use Studio-saved blob images as references; OpenRouter cannot fetch private /api/studio/blobs URLs.",
        },
        { status: 401 }
      );
    }

    let resolvedRefUrls: string[];
    let resolvedFontInputs: Array<{ font_url: string; text: string }>;
    let resolvedSuperResRefs: string[];
    try {
      resolvedRefUrls = await Promise.all(
        refUrls.map((u) => resolveImageUrlForOpenRouter(u, userId))
      );
      resolvedFontInputs = await Promise.all(
        fontPairsRaw.map(async (f) => ({
          font_url: await resolveImageUrlForOpenRouter(f.font_url, userId),
          text: f.text,
        }))
      );
      resolvedSuperResRefs =
        superResUrlsRaw.length > 0
          ? await Promise.all(
              superResUrlsRaw.map((u) => resolveImageUrlForOpenRouter(u, userId))
            )
          : [];
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to resolve reference images";
      return NextResponse.json({ error: { message: msg } }, { status: 400 });
    }

    if (body.imageApi === "images") {
      const n = typeof body.n === "number" ? body.n : undefined;
      const resolution =
        typeof body.resolution === "string" && body.resolution.trim()
          ? body.resolution.trim()
          : typeof image_size === "string" && image_size.trim()
            ? image_size
            : undefined;
      const aspect =
        typeof aspect_ratio === "string" && aspect_ratio.trim() ? aspect_ratio.trim() : undefined;
      const payload = buildImagesApiPayload({
        model: typeof model === "string" ? model : "",
        prompt: typeof prompt === "string" ? prompt : "",
        aspectRatio: aspect,
        resolution,
        n,
        referenceUrls: resolvedRefUrls,
      });
      const res = await fetch("https://openrouter.ai/api/v1/images", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://openrouter-studio.local",
          "X-Title": "OpenRouter Studio",
        },
        body: JSON.stringify(payload),
      });
      const raw = await res.text();
      let data: unknown;
      try {
        data = JSON.parse(raw);
      } catch {
        return NextResponse.json(
          {
            error: {
              message: `OpenRouter returned non-JSON (proxy or gateway issue?). First bytes: ${raw.slice(0, 180).replace(/\s+/g, " ")}`,
            },
          },
          { status: 502 }
        );
      }
      if (!res.ok) {
        return NextResponse.json(
          typeof data === "object" && data ? data : { error: { message: raw.slice(0, 400) } },
          { status: res.status }
        );
      }
      const parsed = parseImagesApiImages(data);
      const urls: string[] = [];
      for (const image of parsed) {
        const rawUrl = dataUrlFromImagesApiImage(image);
        if (!rawUrl) continue;
        urls.push(await inlineRemoteImage(rawUrl));
      }
      if (urls.length === 0) {
        return NextResponse.json(
          {
            error: {
              message: "The Images API returned no image. Try another model or adjust the prompt.",
              model,
            },
          },
          { status: 502 }
        );
      }
      return NextResponse.json({ data: urls.map((url) => ({ url })) });
    }

    const messages: Array<Record<string, unknown>> = [];

    // Reference image(s): text first, then each image (OpenRouter multimodal guidance).
    if (resolvedRefUrls.length > 0) {
      const defaultWithRef =
        mode === "img2img" ? "Transform this image" : "Generate an image";
      const content: Array<Record<string, unknown>> = [
        { type: "text", text: prompt || defaultWithRef },
      ];
      for (const url of resolvedRefUrls) {
        content.push({ type: "image_url", image_url: { url } });
      }
      messages.push({ role: "user", content });
    } else {
      messages.push({
        role: "user",
        content: prompt || "Generate an image",
      });
    }

    let modalities: string[] = ["image", "text"];
    if (Array.isArray(modalitiesFromBody)) {
      const m = modalitiesFromBody.filter((x): x is string => typeof x === "string");
      if (m.length > 0 && m.every((x) => x === "image" || x === "text")) {
        modalities = m;
      }
    }

    const payload: Record<string, unknown> = {
      model,
      messages,
      modalities,
    };

    // Add image_config if aspect ratio or size specified
    const imageConfig: Record<string, unknown> = {};
    if (aspect_ratio) imageConfig.aspect_ratio = aspect_ratio;
    if (image_size) imageConfig.image_size = image_size;

    if (resolvedFontInputs.length > 0) {
      imageConfig.font_inputs = resolvedFontInputs;
    }

    if (resolvedSuperResRefs.length > 0) {
      imageConfig.super_resolution_references = resolvedSuperResRefs;
    }

    if (Object.keys(imageConfig).length > 0) {
      payload.image_config = imageConfig;
    }

    const res = await fetchFromOpenRouter("/v1/chat/completions", apiKey, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const raw = await res.text();
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        {
          error: {
            message: `OpenRouter returned non-JSON (proxy or gateway issue?). First bytes: ${raw.slice(0, 180).replace(/\s+/g, " ")}`,
          },
        },
        { status: 502 }
      );
    }

    const topError = data.error;
    if (topError != null) {
      if (typeof topError === "string") {
        return NextResponse.json(
          { error: { message: topError } },
          { status: 502 }
        );
      }
      if (typeof topError === "object") {
        const msg = (topError as Record<string, unknown>).message;
        return NextResponse.json(
          {
            error: {
              message:
                typeof msg === "string"
                  ? msg
                  : "OpenRouter returned an error without a message",
            },
          },
          { status: 502 }
        );
      }
    }

    const choices = data.choices as unknown[] | undefined;
    if (!Array.isArray(choices) || choices.length === 0) {
      return NextResponse.json(
        {
          error: {
            message:
              "OpenRouter returned no choices. The model may have refused the request, or the upstream response was truncated (check proxy timeouts if this happens quickly).",
            model,
          },
        },
        { status: 502 }
      );
    }

    const choice = choices[0] as Record<string, unknown> | undefined;
    const message = choice?.message;
    const imageUrl = extractGeneratedImageUrl(message);

    if (imageUrl) {
      // If the model returned an HTTP URL (e.g. a signed CDN URL that expires), fetch it
      // server-side and return a data URL instead — otherwise the image disappears when
      // the CDN URL expires and the workflow is reloaded.
      if (imageUrl.startsWith("http://") || imageUrl.startsWith("https://")) {
        try {
          const imgRes = await fetch(imageUrl);
          if (imgRes.ok) {
            const contentType = (imgRes.headers.get("content-type") || "image/png").split(";")[0].trim();
            const buf = await imgRes.arrayBuffer();
            const dataUrl = `data:${contentType};base64,${Buffer.from(buf).toString("base64")}`;
            return NextResponse.json({ data: [{ url: dataUrl }] });
          }
        } catch {
          // Fetch failed — fall back to the original URL
        }
      }
      return NextResponse.json({ data: [{ url: imageUrl }] });
    }

    const textHint =
      message && typeof message === "object"
        ? (() => {
            const c = (message as Record<string, unknown>).content;
            if (typeof c === "string" && c.trim()) return c.slice(0, 400);
            return undefined;
          })()
        : undefined;
    const finish = choice?.finish_reason;

    return NextResponse.json(
      {
        error: {
          message:
            "The model returned no image. Try another image model, adjust the prompt, or check that the model supports image output with the current modalities.",
          hint: textHint,
          finish_reason: finish,
          model,
        },
      },
      { status: 502 }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
