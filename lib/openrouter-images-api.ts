/**
 * Request and response helpers for POST /api/v1/images.
 * @see https://openrouter.ai/docs/guides/overview/multimodal/image-generation
 */

export function buildImagesApiPayload(input: {
  model: string;
  prompt?: string;
  aspectRatio?: string;
  resolution?: string;
  n?: number;
  referenceUrls?: string[];
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: input.model,
    prompt: input.prompt?.trim() || "Generate an image",
    response_format: "b64_json",
  };
  if (input.aspectRatio) payload.aspect_ratio = input.aspectRatio;
  if (input.resolution) payload.resolution = input.resolution;
  if (typeof input.n === "number" && Number.isFinite(input.n) && input.n > 1) {
    payload.n = Math.min(10, Math.max(1, Math.floor(input.n)));
  }
  const refs = (input.referenceUrls ?? []).filter((url) => url.trim().length > 0);
  if (refs.length > 0) {
    payload.input_references = refs.map((url) => ({
      type: "image_url",
      image_url: { url },
    }));
  }
  return payload;
}

export type ImagesApiImage = {
  url?: string;
  b64?: string;
  mediaType?: string;
};

/** Pull `data[]` entries from an Images API JSON body (url or inline base64). */
export function parseImagesApiImages(json: unknown): ImagesApiImage[] {
  const root = json && typeof json === "object" ? (json as { data?: unknown }).data : undefined;
  if (!Array.isArray(root)) return [];
  const images: ImagesApiImage[] = [];
  for (const item of root) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const url = typeof row.url === "string" && row.url.length > 0 ? row.url : undefined;
    const b64 =
      typeof row.b64_json === "string" && row.b64_json.length > 0 ? row.b64_json : undefined;
    const mediaType =
      typeof row.media_type === "string" && row.media_type.trim()
        ? row.media_type.split(";")[0].trim()
        : undefined;
    if (!url && !b64) continue;
    images.push({ url, b64, mediaType });
  }
  return images;
}

export function dataUrlFromImagesApiImage(image: ImagesApiImage): string | undefined {
  if (image.url) return image.url;
  if (!image.b64) return undefined;
  const media = image.mediaType || "image/png";
  return `data:${media};base64,${image.b64}`;
}
