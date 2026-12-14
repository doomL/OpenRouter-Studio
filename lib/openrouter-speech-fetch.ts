import {
  buildSpeechApiPayload,
  resolveSpeechFormat,
  speechMimeType,
  wavFromPcm16Mono,
} from "@/lib/openrouter-speech";

const SPEECH_URL = "https://openrouter.ai/api/v1/audio/speech";

export async function requestOpenRouterSpeech(
  apiKey: string,
  input: {
    model: string;
    text: string;
    voice?: string;
    requestedFormat?: string;
    allowedFormats?: string[];
  }
): Promise<
  | { ok: true; audioDataUrl: string; format: string }
  | { ok: false; status: number; error: unknown }
> {
  const text = input.text.trim();
  if (!input.model.trim()) {
    return { ok: false, status: 400, error: { message: "model is required" } };
  }
  if (!text) {
    return {
      ok: false,
      status: 400,
      error: {
        message: "Speech needs non-empty text. Connect a prompt or upstream text.",
      },
    };
  }

  const { responseFormat, playbackFormat } = resolveSpeechFormat(
    input.requestedFormat,
    input.allowedFormats ?? []
  );
  const payload = buildSpeechApiPayload({
    model: input.model.trim(),
    text,
    voice: input.voice,
    responseFormat,
  });

  const res = await fetch(SPEECH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://openrouter-studio.local",
      "X-Title": "OpenRouter Studio",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text();
    try {
      return { ok: false, status: res.status, error: JSON.parse(errText) };
    } catch {
      return { ok: false, status: res.status, error: { message: errText } };
    }
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) {
    return { ok: false, status: 502, error: { message: "The speech model returned no audio." } };
  }

  let bytes: Uint8Array = buf;
  let formatOut = playbackFormat;
  if (playbackFormat === "pcm") {
    bytes = wavFromPcm16Mono(buf);
    formatOut = "wav";
  }
  const headerType = res.headers.get("content-type")?.split(";")[0]?.trim();
  const mime =
    playbackFormat === "pcm"
      ? "audio/wav"
      : headerType && headerType.startsWith("audio/")
        ? headerType
        : speechMimeType(formatOut);
  const audioDataUrl = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  return { ok: true, audioDataUrl, format: formatOut };
}
