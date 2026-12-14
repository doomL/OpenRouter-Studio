import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTranscriptionApiPayload,
  transcriptTextFromResponse,
} from "./openrouter-transcription";

test("builds a transcriptions request and skips the default instruction", () => {
  const payload = buildTranscriptionApiPayload({
    model: "openai/whisper-large-v3",
    audioBase64: "UklGRg==",
    format: "mpeg",
    instruction: "Transcribe the audio in the language it is spoken.",
  });
  assert.deepEqual(payload, {
    model: "openai/whisper-large-v3",
    input_audio: { data: "UklGRg==", format: "mp3" },
  });
});

test("forwards a custom instruction as prompt context", () => {
  const payload = buildTranscriptionApiPayload({
    model: "openai/whisper-1",
    audioBase64: "QQ==",
    format: "pcm16",
    instruction: "OpenRouter, Seedream",
  });
  assert.equal(payload.prompt, "OpenRouter, Seedream");
  assert.equal((payload.input_audio as { format: string }).format, "wav");
});

test("reads the transcript text field", () => {
  assert.equal(transcriptTextFromResponse({ text: " hello " }), "hello");
  assert.equal(transcriptTextFromResponse({}), "");
});
