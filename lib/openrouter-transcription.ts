/**
 * POST /api/v1/audio/transcriptions.
 * `input_audio.data` is raw base64, not a data URL.
 * @see https://openrouter.ai/docs/guides/overview/multimodal/stt
 */

const GENERIC_INSTRUCTION = "Transcribe the audio in the language it is spoken.";

export function normalizeTranscriptionFormat(format: string): string {
  const f = format.trim().toLowerCase();
  if (f === "pcm16" || f === "pcm") return "wav";
  if (f === "mpeg") return "mp3";
  return f || "wav";
}

/**
 * `prompt` is context for the recognizer, not a rewrite instruction.
 * Skip the node's default sentence so it is not treated as vocabulary.
 */
export function transcriptionPromptFromInstruction(instruction: string | undefined): string | undefined {
  const text = instruction?.trim() ?? "";
  if (!text || text === GENERIC_INSTRUCTION) return undefined;
  return text;
}

export function buildTranscriptionApiPayload(input: {
  model: string;
  audioBase64: string;
  format: string;
  instruction?: string;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: input.model,
    input_audio: {
      data: input.audioBase64,
      format: normalizeTranscriptionFormat(input.format),
    },
  };
  const prompt = transcriptionPromptFromInstruction(input.instruction);
  if (prompt) payload.prompt = prompt;
  return payload;
}

export function transcriptTextFromResponse(json: unknown): string {
  if (!json || typeof json !== "object") return "";
  const text = (json as { text?: unknown }).text;
  return typeof text === "string" ? text.trim() : "";
}
