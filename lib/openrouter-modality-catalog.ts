import {
  formatPrice,
  type ImageGenerationCapabilities,
  type OpenRouterModel,
  type SpeechGenerationCapabilities,
} from "@/lib/models";

/**
 * Drop batch variants and OpenRouter auto-routers from modality pickers.
 * Alias ids (`~vendor/model`) are shortcuts to another model, not a separate generator.
 */
export function isHiddenCatalogModel(id: string): boolean {
  const s = id.trim();
  if (!s) return true;
  if (s.includes(":batch")) return true;
  if (s.startsWith("openrouter/")) return true;
  if (s.startsWith("~")) return true;
  return false;
}

type GeneralModel = {
  id: string;
  name: string;
  description?: string;
  contextLength: number;
  inputMods: string[];
  outputMods: string[];
  pricing?: { prompt: string; completion: string };
  priceLabel?: string;
  voices: string[];
};

type ImagesApiModel = {
  id: string;
  name: string;
  description?: string;
  outputMods: string[];
  caps: Omit<ImageGenerationCapabilities, "api">;
};

const FALLBACK_SPEECH_FORMATS = ["mp3", "pcm", "wav"];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
}

function modalityList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim()) out.push(item);
    else if (item && typeof item === "object" && typeof (item as { type?: unknown }).type === "string") {
      out.push((item as { type: string }).type);
    }
  }
  return out;
}

function enumValues(desc: unknown): string[] {
  const o = asRecord(desc);
  if (!o || o.type !== "enum") return [];
  return stringList(o.values);
}

function intRange(desc: unknown): { min: number; max: number } | null {
  const o = asRecord(desc);
  if (!o) return null;
  if (o.type !== "range" && o.type !== "integer") return null;
  if (typeof o.min !== "number" || typeof o.max !== "number") return null;
  if (!Number.isFinite(o.min) || !Number.isFinite(o.max)) return null;
  return { min: o.min, max: o.max };
}

function priceLabelFromV1(pricing: Record<string, unknown> | undefined): string | undefined {
  if (!pricing) return undefined;
  const prompt = typeof pricing.prompt === "string" ? pricing.prompt : "0";
  const promptNum = parseFloat(prompt);
  if (!Number.isNaN(promptNum) && promptNum > 0) return formatPrice(prompt);
  const imageToken =
    typeof pricing.image_token === "string"
      ? pricing.image_token
      : typeof pricing.image === "string"
        ? pricing.image
        : undefined;
  if (imageToken && parseFloat(imageToken) > 0) return formatPrice(imageToken);
  const audio = typeof pricing.audio === "string" ? pricing.audio : undefined;
  if (audio && parseFloat(audio) > 0) return formatPrice(audio);
  return formatPrice(prompt);
}

function parseGeneralModel(raw: unknown): GeneralModel | null {
  const o = asRecord(raw);
  if (!o) return null;
  const id = typeof o.id === "string" ? o.id.trim() : "";
  if (!id || isHiddenCatalogModel(id)) return null;
  const arch = asRecord(o.architecture);
  const pricingRaw = asRecord(o.pricing);
  const prompt = pricingRaw && typeof pricingRaw.prompt === "string" ? pricingRaw.prompt : "0";
  const completion =
    pricingRaw && typeof pricingRaw.completion === "string" ? pricingRaw.completion : "0";
  return {
    id,
    name: typeof o.name === "string" && o.name.trim() ? o.name : id,
    description: typeof o.description === "string" ? o.description : undefined,
    contextLength: typeof o.context_length === "number" ? o.context_length : 0,
    inputMods: modalityList(arch?.input_modalities),
    outputMods: modalityList(arch?.output_modalities),
    pricing: pricingRaw ? { prompt: prompt || "0", completion: completion || "0" } : undefined,
    priceLabel: priceLabelFromV1(pricingRaw ?? undefined),
    voices: stringList(o.supported_voices),
  };
}

function referenceRangeFromImagesRow(o: Record<string, unknown>): { min: number; max: number } | null {
  const sp = asRecord(o.supported_parameters);
  const fromParams = intRange(sp?.input_references);
  if (fromParams) return fromParams;
  const inputs = o.input_modalities;
  if (!Array.isArray(inputs)) return null;
  for (const item of inputs) {
    const row = asRecord(item);
    if (!row || row.type !== "image") continue;
    const supported = asRecord(row.supported_inputs);
    const refs = intRange(supported?.references);
    if (refs) return refs;
  }
  return null;
}

function parseImagesApiModel(raw: unknown): ImagesApiModel | null {
  const o = asRecord(raw);
  if (!o) return null;
  const id = typeof o.id === "string" ? o.id.trim() : "";
  if (!id || isHiddenCatalogModel(id)) return null;
  const sp = asRecord(o.supported_parameters) ?? {};
  const arch = asRecord(o.architecture);
  const n = intRange(sp.n);
  const refs = referenceRangeFromImagesRow(o);
  return {
    id,
    name: typeof o.name === "string" && o.name.trim() ? o.name : id,
    description: typeof o.description === "string" ? o.description : undefined,
    outputMods: modalityList(arch?.output_modalities),
    caps: {
      aspectRatios: enumValues(sp.aspect_ratio),
      resolutions: enumValues(sp.resolution),
      nMin: n?.min ?? 1,
      nMax: n?.max ?? 1,
      referenceMin: refs ? refs.min : null,
      referenceMax: refs ? refs.max : null,
    },
  };
}

function speechCapsFromDedicated(raw: unknown): SpeechGenerationCapabilities | null {
  const o = asRecord(raw);
  if (!o) return null;
  const outs = Array.isArray(o.output_modalities) ? o.output_modalities : [];
  const speech = outs
    .map((item) => asRecord(item))
    .find((item) => item?.type === "speech");
  const sp = asRecord(speech?.supported_parameters) ?? {};
  const voice = asRecord(sp.voice);
  const enumVoices = voice ? enumValues(voice) : [];
  const formats = enumValues(sp.response_format);
  return {
    voices: enumVoices,
    voiceUnlisted: enumVoices.length === 0,
    responseFormats: formats.length > 0 ? formats : [...FALLBACK_SPEECH_FORMATS],
  };
}

function toModel(
  base: {
    id: string;
    name: string;
    description?: string;
    contextLength?: number;
    outputMods: string[];
    pricing?: { prompt: string; completion: string };
    priceLabel?: string;
    voices?: string[];
  },
  extra: Partial<OpenRouterModel>
): OpenRouterModel {
  const voices = base.voices && base.voices.length > 0 ? base.voices : undefined;
  return {
    id: base.id,
    name: base.name,
    description: base.description,
    pricing: base.pricing,
    priceLabel: base.priceLabel,
    context_length: base.contextLength ?? 0,
    output_modalities: base.outputMods.length > 0 ? [...base.outputMods] : undefined,
    supported_tts_voices: voices,
    ...extra,
    ...(extra.supported_tts_voices ? { supported_tts_voices: extra.supported_tts_voices } : {}),
  };
}

export function buildImageCatalog(
  generalImageRows: unknown[],
  imagesApiRows: unknown[]
): OpenRouterModel[] {
  const general = new Map<string, GeneralModel>();
  for (const row of generalImageRows) {
    const parsed = parseGeneralModel(row);
    if (!parsed) continue;
    if (!parsed.outputMods.includes("image")) continue;
    general.set(parsed.id, parsed);
  }

  const imagesApi = new Map<string, ImagesApiModel>();
  const imagesOrder: string[] = [];
  for (const row of imagesApiRows) {
    const parsed = parseImagesApiModel(row);
    if (!parsed || imagesApi.has(parsed.id)) continue;
    imagesApi.set(parsed.id, parsed);
    imagesOrder.push(parsed.id);
  }

  const ordered = [...imagesOrder];
  for (const id of general.keys()) {
    if (!imagesApi.has(id)) ordered.push(id);
  }

  const models: OpenRouterModel[] = [];
  for (const id of ordered) {
    const g = general.get(id);
    const img = imagesApi.get(id);
    const outputMods = g?.outputMods ?? img?.outputMods ?? ["image"];
    if (!outputMods.includes("image")) continue;
    const api: ImageGenerationCapabilities["api"] = outputMods.includes("text") ? "chat" : "images";
    const caps = img?.caps;
    const image_generation: ImageGenerationCapabilities = {
      api,
      aspectRatios: caps?.aspectRatios ?? [],
      resolutions: caps?.resolutions ?? [],
      nMin: caps?.nMin ?? 1,
      nMax: caps?.nMax ?? 1,
      referenceMin: caps?.referenceMin ?? null,
      referenceMax: caps?.referenceMax ?? null,
    };
    models.push(
      toModel(
        {
          id,
          name: g?.name || img?.name || id,
          description: g?.description || img?.description,
          contextLength: g?.contextLength,
          outputMods,
          pricing: g?.pricing,
          priceLabel: g?.priceLabel,
          voices: g?.voices,
        },
        { image_generation }
      )
    );
  }
  return models;
}

export function buildSpeechCatalog(
  generalSpeechRows: unknown[],
  speechApiRows: unknown[]
): OpenRouterModel[] {
  const general = new Map<string, GeneralModel>();
  for (const row of generalSpeechRows) {
    const parsed = parseGeneralModel(row);
    if (!parsed) continue;
    if (!parsed.outputMods.includes("speech")) continue;
    general.set(parsed.id, parsed);
  }

  const dedicated = new Map<string, { name: string; description?: string; caps: SpeechGenerationCapabilities }>();
  const order: string[] = [];
  for (const row of speechApiRows) {
    const o = asRecord(row);
    const id = typeof o?.id === "string" ? o.id.trim() : "";
    if (!id || isHiddenCatalogModel(id) || dedicated.has(id)) continue;
    const caps = speechCapsFromDedicated(row);
    if (!caps) continue;
    dedicated.set(id, {
      name: typeof o?.name === "string" && o.name.trim() ? o.name : id,
      description: typeof o?.description === "string" ? o.description : undefined,
      caps,
    });
    order.push(id);
  }
  for (const id of general.keys()) {
    if (!dedicated.has(id)) order.push(id);
  }

  return order.map((id) => {
    const g = general.get(id);
    const d = dedicated.get(id);
    const caps = d?.caps;
    const voices = caps && caps.voices.length > 0 ? caps.voices : g?.voices ?? [];
    const speech_generation: SpeechGenerationCapabilities = {
      voices,
      voiceUnlisted: voices.length === 0,
      responseFormats:
        caps?.responseFormats && caps.responseFormats.length > 0
          ? caps.responseFormats
          : [...FALLBACK_SPEECH_FORMATS],
    };
    return toModel(
      {
        id,
        name: g?.name || d?.name || id,
        description: g?.description || d?.description,
        contextLength: g?.contextLength,
        outputMods: g?.outputMods ?? ["speech"],
        pricing: g?.pricing,
        priceLabel: g?.priceLabel,
        voices,
      },
      { speech_generation }
    );
  });
}

export function buildAudioCatalog(generalAudioRows: unknown[]): OpenRouterModel[] {
  const models: OpenRouterModel[] = [];
  const seen = new Set<string>();
  for (const row of generalAudioRows) {
    const parsed = parseGeneralModel(row);
    if (!parsed || seen.has(parsed.id)) continue;
    if (!parsed.outputMods.includes("audio")) continue;
    seen.add(parsed.id);
    models.push(
      toModel(
        {
          id: parsed.id,
          name: parsed.name,
          description: parsed.description,
          contextLength: parsed.contextLength,
          outputMods: parsed.outputMods,
          pricing: parsed.pricing,
          priceLabel: parsed.priceLabel,
          voices: parsed.voices,
        },
        {}
      )
    );
  }
  return models;
}

export function buildTranscriptionCatalog(
  generalTranscriptionRows: unknown[],
  transcriptionApiRows: unknown[],
  chatCatalogRows: unknown[]
): OpenRouterModel[] {
  const general = new Map<string, GeneralModel>();
  for (const row of generalTranscriptionRows) {
    const parsed = parseGeneralModel(row);
    if (!parsed) continue;
    if (!parsed.outputMods.includes("transcription")) continue;
    general.set(parsed.id, parsed);
  }

  const dedicatedIds: string[] = [];
  const dedicatedMeta = new Map<string, { name: string; description?: string }>();
  for (const row of transcriptionApiRows) {
    const o = asRecord(row);
    const id = typeof o?.id === "string" ? o.id.trim() : "";
    if (!id || isHiddenCatalogModel(id) || dedicatedMeta.has(id)) continue;
    dedicatedMeta.set(id, {
      name: typeof o?.name === "string" && o.name.trim() ? o.name : id,
      description: typeof o?.description === "string" ? o.description : undefined,
    });
    dedicatedIds.push(id);
  }
  for (const id of general.keys()) {
    if (!dedicatedMeta.has(id)) dedicatedIds.push(id);
  }

  const models: OpenRouterModel[] = dedicatedIds.map((id) => {
    const g = general.get(id);
    const d = dedicatedMeta.get(id);
    return toModel(
      {
        id,
        name: g?.name || d?.name || id,
        description: g?.description || d?.description,
        contextLength: g?.contextLength,
        outputMods: g?.outputMods ?? ["transcription"],
        pricing: g?.pricing,
        priceLabel: g?.priceLabel,
      },
      { transcription_api: "transcriptions" }
    );
  });

  const seen = new Set(models.map((m) => m.id));
  for (const row of chatCatalogRows) {
    const parsed = parseGeneralModel(row);
    if (!parsed || seen.has(parsed.id)) continue;
    if (!parsed.inputMods.includes("audio")) continue;
    if (!parsed.outputMods.includes("text")) continue;
    if (parsed.outputMods.includes("transcription")) continue;
    seen.add(parsed.id);
    models.push(
      toModel(
        {
          id: parsed.id,
          name: parsed.name,
          description: parsed.description,
          contextLength: parsed.contextLength,
          outputMods: parsed.outputMods,
          pricing: parsed.pricing,
          priceLabel: parsed.priceLabel,
        },
        { transcription_api: "chat" }
      )
    );
  }
  return models;
}

export function rowsFromModelsResponse(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  const o = asRecord(json);
  return Array.isArray(o?.data) ? o.data : [];
}
