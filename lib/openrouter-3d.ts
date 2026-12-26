import { openRouterApiUrl } from "@/lib/openrouter-api-base";

export const THREE_D_PROMPT_MAX_CHARS = 1024;
export const THREE_D_FACE_COUNT_MIN = 3000;
export const THREE_D_FACE_COUNT_MAX = 1_500_000;
export const THREE_D_DEFAULT_MODEL = "tencent/hy-3d-3.6";

export const THREE_D_VIEW_ROLES = [
  "back_view",
  "left_view",
  "right_view",
  "top_view",
  "bottom_view",
] as const;

export type ThreeDViewRole = (typeof THREE_D_VIEW_ROLES)[number];

export type ThreeDImageRef = {
  role: ThreeDViewRole;
  url: string;
};

export type ThreeDSubmitInput = {
  model: string;
  prompt?: string;
  image_url?: string;
  images?: ThreeDImageRef[];
  output_format?: string;
  enable_pbr?: boolean;
  face_count?: number;
  seed?: number;
};

export type ThreeDSupportedParameters = {
  output_format?: { type?: string; values?: string[]; default?: string };
  face_count?: { type?: string; min?: number; max?: number };
  enable_pbr?: { type?: string };
  images?: { type?: string };
};

export type ThreeDModel = {
  id: string;
  name: string;
  description?: string;
  canonical_slug?: string;
  max_prompt_characters?: number;
  pricing?: { request?: string; image_request?: string };
  priceLabel?: string;
  supported_parameters?: ThreeDSupportedParameters;
  input_modalities?: Array<{ type: string }>;
  output_modalities?: Array<{ type: string; format?: string }>;
};

export type ThreeDJobStatus =
  | "queued"
  | "in_progress"
  | "completed"
  | "failed"
  | "expired"
  | string;

export type ThreeDJob = {
  id?: string;
  generation_id?: string;
  polling_url?: string;
  model?: string;
  status?: ThreeDJobStatus;
  status_detail?: string;
  error?: string;
  unsigned_urls?: string[];
  expires_at?: string;
  expires_at_unix?: number;
  usage?: { cost?: number; is_byok?: boolean };
};

export type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export class OpenRouter3DError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "OpenRouter3DError";
    this.status = status;
  }
}

export const THREE_D_FALLBACK_MODELS: ThreeDModel[] = [
  {
    id: THREE_D_DEFAULT_MODEL,
    name: "Tencent: HY 3D 3.6",
    description:
      "HY 3D 3.6 from Tencent generates textured meshes. Text-to-3D and Image-to-3D.",
    max_prompt_characters: THREE_D_PROMPT_MAX_CHARS,
    pricing: { request: "1.4", image_request: "1.3" },
    priceLabel: "~$1.40 text / ~$1.30 image",
    supported_parameters: {
      output_format: { type: "enum", values: ["glb"], default: "glb" },
      face_count: {
        type: "range",
        min: THREE_D_FACE_COUNT_MIN,
        max: THREE_D_FACE_COUNT_MAX,
      },
      enable_pbr: { type: "boolean" },
      images: { type: "boolean" },
    },
    input_modalities: [{ type: "text" }, { type: "image" }],
    output_modalities: [{ type: "3d", format: "glb" }],
  },
];

const COMMON_HEADERS = {
  "HTTP-Referer": "https://openrouter-studio.local",
  "X-Title": "OpenRouter Studio",
};

export function isThreeDViewRole(value: string): value is ThreeDViewRole {
  return (THREE_D_VIEW_ROLES as readonly string[]).includes(value);
}

export function formatThreeDPriceLabel(model: ThreeDModel): string {
  if (model.priceLabel) return model.priceLabel;
  const text = model.pricing?.request;
  const image = model.pricing?.image_request;
  const parts: string[] = [];
  if (text) {
    const n = parseFloat(text);
    parts.push(Number.isFinite(n) ? `~$${n.toFixed(2)} text` : `$${text} text`);
  }
  if (image) {
    const n = parseFloat(image);
    parts.push(Number.isFinite(n) ? `~$${n.toFixed(2)} image` : `$${image} image`);
  }
  return parts.join(" / ") || "Alpha";
}

export function parseThreeDModelsResponse(json: unknown): ThreeDModel[] {
  if (!json || typeof json !== "object") return [];
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const out: ThreeDModel[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id : "";
    if (!id) continue;
    const pricingRaw =
      r.pricing && typeof r.pricing === "object"
        ? (r.pricing as Record<string, unknown>)
        : undefined;
    const model: ThreeDModel = {
      id,
      name: typeof r.name === "string" && r.name ? r.name : id,
      description: typeof r.description === "string" ? r.description : undefined,
      canonical_slug:
        typeof r.canonical_slug === "string" ? r.canonical_slug : undefined,
      max_prompt_characters:
        typeof r.max_prompt_characters === "number"
          ? r.max_prompt_characters
          : undefined,
      pricing: pricingRaw
        ? {
            request:
              pricingRaw.request != null ? String(pricingRaw.request) : undefined,
            image_request:
              pricingRaw.image_request != null
                ? String(pricingRaw.image_request)
                : undefined,
          }
        : undefined,
      supported_parameters:
        r.supported_parameters && typeof r.supported_parameters === "object"
          ? (r.supported_parameters as ThreeDSupportedParameters)
          : undefined,
      input_modalities: Array.isArray(r.input_modalities)
        ? (r.input_modalities as Array<{ type: string }>)
        : undefined,
      output_modalities: Array.isArray(r.output_modalities)
        ? (r.output_modalities as Array<{ type: string; format?: string }>)
        : undefined,
    };
    model.priceLabel = formatThreeDPriceLabel(model);
    out.push(model);
  }
  return out;
}

export function modelsWithFallback(models: ThreeDModel[]): ThreeDModel[] {
  if (models.length > 0) return models;
  return THREE_D_FALLBACK_MODELS.map((m) => ({
    ...m,
    priceLabel: formatThreeDPriceLabel(m),
  }));
}

function trimOrEmpty(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function buildThreeDSubmitPayload(
  input: ThreeDSubmitInput
): Record<string, unknown> {
  const model = trimOrEmpty(input.model);
  if (!model) {
    throw new OpenRouter3DError("model is required", 400);
  }

  const prompt = trimOrEmpty(input.prompt);
  const imageUrl = trimOrEmpty(input.image_url);
  if (prompt && imageUrl) {
    throw new OpenRouter3DError(
      "Send exactly one of prompt (text-to-3D) or image_url (image-to-3D), not both.",
      400
    );
  }
  if (!prompt && !imageUrl) {
    throw new OpenRouter3DError(
      "Send exactly one of prompt (text-to-3D) or image_url (image-to-3D).",
      400
    );
  }
  if (prompt && prompt.length > THREE_D_PROMPT_MAX_CHARS) {
    throw new OpenRouter3DError(
      `Prompt must be at most ${THREE_D_PROMPT_MAX_CHARS} characters.`,
      400
    );
  }

  const payload: Record<string, unknown> = { model };
  if (prompt) payload.prompt = prompt;
  if (imageUrl) payload.image_url = imageUrl;

  if (imageUrl && Array.isArray(input.images) && input.images.length > 0) {
    const seen = new Set<string>();
    const images: ThreeDImageRef[] = [];
    for (const item of input.images) {
      if (!item || typeof item !== "object") continue;
      const role = trimOrEmpty(item.role);
      const url = trimOrEmpty(item.url);
      if (!role || !url) continue;
      if (!isThreeDViewRole(role)) {
        throw new OpenRouter3DError(`Unsupported image role: ${role}`, 400);
      }
      if (seen.has(role)) {
        throw new OpenRouter3DError(`Duplicate image role: ${role}`, 400);
      }
      seen.add(role);
      images.push({ role, url });
    }
    if (images.length > 0) payload.images = images;
  }

  const outputFormat = trimOrEmpty(input.output_format) || "glb";
  payload.output_format = outputFormat;

  if (typeof input.enable_pbr === "boolean") {
    payload.enable_pbr = input.enable_pbr;
  }

  if (input.face_count != null) {
    const n = Number(input.face_count);
    if (!Number.isInteger(n) || n < THREE_D_FACE_COUNT_MIN || n > THREE_D_FACE_COUNT_MAX) {
      throw new OpenRouter3DError(
        `face_count must be an integer between ${THREE_D_FACE_COUNT_MIN} and ${THREE_D_FACE_COUNT_MAX}.`,
        400
      );
    }
    payload.face_count = n;
  }

  if (input.seed != null) {
    const seed = Number(input.seed);
    if (!Number.isInteger(seed) || seed < 0) {
      throw new OpenRouter3DError("seed must be a non-negative integer.", 400);
    }
    payload.seed = seed;
  }

  return payload;
}

export function mapThreeDHttpError(status: number, bodyText: string): string {
  const snippet = bodyText.trim().slice(0, 400);
  if (status === 403) {
    return (
      "3D Generation is only available in the Global data region. " +
      "This API key is restricted to another region, lacks permission, or was refused by workspace policy (HTTP 403)."
    );
  }
  if (status === 401) {
    return "Missing or invalid OpenRouter API key (HTTP 401).";
  }
  if (status === 402) {
    return "Insufficient OpenRouter credits or spend limit reached (HTTP 402).";
  }
  if (status === 410) {
    return "The 3D artifact has expired and is no longer downloadable (HTTP 410).";
  }
  if (status === 429) {
    return "OpenRouter rate limit exceeded (HTTP 429). Try again shortly.";
  }
  if (snippet) return `OpenRouter 3D API error (${status}): ${snippet}`;
  return `OpenRouter 3D API error (${status}).`;
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function authHeaders(apiKey: string, json = false): HeadersInit {
  return {
    Authorization: `Bearer ${apiKey}`,
    ...COMMON_HEADERS,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

export async function listThreeDModels(
  apiKey: string,
  fetchImpl: FetchLike = fetch
): Promise<ThreeDModel[]> {
  const res = await fetchImpl(openRouterApiUrl("/alpha/3d/models"), {
    headers: authHeaders(apiKey),
  });
  if (!res.ok) {
    throw new OpenRouter3DError(
      mapThreeDHttpError(res.status, await readErrorBody(res)),
      res.status
    );
  }
  return parseThreeDModelsResponse(await res.json());
}

export async function submitThreeDJob(
  apiKey: string,
  input: ThreeDSubmitInput,
  fetchImpl: FetchLike = fetch
): Promise<ThreeDJob> {
  const payload = buildThreeDSubmitPayload(input);
  const res = await fetchImpl(openRouterApiUrl("/alpha/3d"), {
    method: "POST",
    headers: authHeaders(apiKey, true),
    body: JSON.stringify(payload),
  });
  if (!res.ok && res.status !== 202) {
    throw new OpenRouter3DError(
      mapThreeDHttpError(res.status, await readErrorBody(res)),
      res.status
    );
  }
  const job = (await res.json()) as ThreeDJob;
  if (!job?.id && !job?.generation_id) {
    throw new OpenRouter3DError("3D job submission did not return an id.", 502);
  }
  return job;
}

export function threeDJobId(job: ThreeDJob): string {
  return String(job.id || job.generation_id || "");
}

export async function getThreeDJob(
  apiKey: string,
  jobId: string,
  fetchImpl: FetchLike = fetch
): Promise<ThreeDJob> {
  const res = await fetchImpl(
    openRouterApiUrl(`/alpha/3d/${encodeURIComponent(jobId)}`),
    { headers: authHeaders(apiKey) }
  );
  if (!res.ok) {
    throw new OpenRouter3DError(
      mapThreeDHttpError(res.status, await readErrorBody(res)),
      res.status
    );
  }
  return (await res.json()) as ThreeDJob;
}

export function isTerminalThreeDStatus(status: string | undefined): boolean {
  return status === "completed" || status === "failed" || status === "expired";
}

export function assertThreeDJobSucceeded(job: ThreeDJob): void {
  if (job.status === "failed") {
    throw new OpenRouter3DError(job.error || "3D generation failed.", 502);
  }
  if (job.status === "expired") {
    throw new OpenRouter3DError(job.error || "3D generation expired.", 410);
  }
}

function resolveRedirectUrl(location: string, baseUrl: string): string {
  try {
    return new URL(location, baseUrl).toString();
  } catch {
    return location;
  }
}

/**
 * Download a completed GLB. Request unsigned_urls[0] with the API key and
 * redirect: "manual", then fetch the signed Location URL without Authorization.
 */
export async function downloadThreeDGlb(
  apiKey: string,
  contentUrl: string,
  fetchImpl: FetchLike = fetch
): Promise<{ buffer: Buffer; contentType: string }> {
  const redirectRes = await fetchImpl(contentUrl, {
    headers: authHeaders(apiKey),
    redirect: "manual",
  });

  if (redirectRes.status === 200) {
    const buf = Buffer.from(await redirectRes.arrayBuffer());
    return {
      buffer: buf,
      contentType:
        redirectRes.headers.get("content-type") || "model/gltf-binary",
    };
  }

  if (redirectRes.status < 300 || redirectRes.status >= 400) {
    throw new OpenRouter3DError(
      mapThreeDHttpError(redirectRes.status, await readErrorBody(redirectRes)),
      redirectRes.status
    );
  }

  const location = redirectRes.headers.get("location");
  if (!location) {
    throw new OpenRouter3DError(
      "Missing signed download redirect for the 3D artifact.",
      502
    );
  }

  const signedUrl = resolveRedirectUrl(location, contentUrl);
  const fileRes = await fetchImpl(signedUrl, { redirect: "follow" });
  if (!fileRes.ok) {
    throw new OpenRouter3DError(
      mapThreeDHttpError(fileRes.status, await readErrorBody(fileRes)),
      fileRes.status
    );
  }
  const buf = Buffer.from(await fileRes.arrayBuffer());
  return {
    buffer: buf,
    contentType: fileRes.headers.get("content-type") || "model/gltf-binary",
  };
}

export function contentUrlForJob(job: ThreeDJob, jobId: string): string {
  const fromJob = job.unsigned_urls?.[0];
  if (fromJob) return fromJob;
  return openRouterApiUrl(`/alpha/3d/${encodeURIComponent(jobId)}/content`);
}

export async function pollThreeDJobUntilDone(
  apiKey: string,
  jobId: string,
  opts?: {
    fetchImpl?: FetchLike;
    intervalMs?: number;
    timeoutMs?: number;
    sleep?: (ms: number) => Promise<void>;
  }
): Promise<ThreeDJob> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const intervalMs = opts?.intervalMs ?? 5000;
  const timeoutMs = opts?.timeoutMs ?? 30 * 60 * 1000;
  const sleep =
    opts?.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const start = Date.now();

  while (Date.now() - start <= timeoutMs) {
    const job = await getThreeDJob(apiKey, jobId, fetchImpl);
    if (job.status === "completed") return job;
    if (job.status === "failed" || job.status === "expired") {
      assertThreeDJobSucceeded(job);
    }
    await sleep(intervalMs);
  }
  throw new OpenRouter3DError("Timed out waiting for 3D generation.", 504);
}

export function openRouterThreeDDownloadPath(jobId: string): string {
  return `/api/openrouter/3d/download?jobId=${encodeURIComponent(jobId)}`;
}
