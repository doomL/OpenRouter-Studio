/**
 * POST /api/v1/audio/speech helpers.
 * The response is raw audio bytes unless the caller asks for a URL.
 * @see https://openrouter.ai/docs/guides/overview/multimodal/tts
 */

const MIME_BY_FORMAT: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  pcm: "audio/wav",
};

export function routeForOutputModality(modality: string | null | undefined): "speech" | "chat" {
  return modality === "speech" ? "speech" : "chat";
}

/** Prefer an advertised format. pcm is wrapped as WAV so the browser can play it. */
export function resolveSpeechFormat(
  requested: string | undefined,
  allowed: string[]
): { responseFormat: string; playbackFormat: "mp3" | "wav" | "pcm" } {
  const list = allowed.length > 0 ? allowed : ["mp3", "pcm", "wav"];
  const want = (requested || "").trim().toLowerCase();
  const pick = list.includes(want)
    ? want
    : list.includes("mp3")
      ? "mp3"
      : list.includes("wav")
        ? "wav"
        : list[0] || "mp3";
  if (pick === "pcm") return { responseFormat: "pcm", playbackFormat: "pcm" };
  if (pick === "wav") return { responseFormat: "wav", playbackFormat: "wav" };
  if (pick === "mp3") return { responseFormat: "mp3", playbackFormat: "mp3" };
  return { responseFormat: pick, playbackFormat: "mp3" };
}

export function buildSpeechApiPayload(input: {
  model: string;
  text: string;
  voice?: string;
  responseFormat?: string;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: input.model,
    input: input.text,
  };
  const voice = input.voice?.trim();
  if (voice) payload.voice = voice;
  if (input.responseFormat) payload.response_format = input.responseFormat;
  return payload;
}

export function wavFromPcm16Mono(
  pcm: Uint8Array,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Uint8Array {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, Buffer.from(pcm)]);
}

export function speechMimeType(playbackFormat: string): string {
  return MIME_BY_FORMAT[playbackFormat] || "application/octet-stream";
}
