import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSpeechApiPayload,
  resolveSpeechFormat,
  routeForOutputModality,
  wavFromPcm16Mono,
} from "./openrouter-speech";

test("speech routing follows output modality, not the model id", () => {
  assert.equal(routeForOutputModality("speech"), "speech");
  assert.equal(routeForOutputModality("audio"), "chat");
  assert.equal(routeForOutputModality("elevenlabs/eleven-v3"), "chat");
  assert.equal(routeForOutputModality(undefined), "chat");
});

test("picks an advertised speech format and marks pcm for wav wrapping", () => {
  assert.deepEqual(resolveSpeechFormat("wav", ["mp3", "pcm"]), {
    responseFormat: "mp3",
    playbackFormat: "mp3",
  });
  assert.deepEqual(resolveSpeechFormat("pcm", ["pcm", "wav"]), {
    responseFormat: "pcm",
    playbackFormat: "pcm",
  });
  assert.equal(resolveSpeechFormat(undefined, ["pcm", "wav"]).responseFormat, "wav");
});

test("omits voice when the caller does not set one", () => {
  const payload = buildSpeechApiPayload({
    model: "qwen/qwen-audio-3.1-tts-next",
    text: "Hello",
    responseFormat: "mp3",
  });
  assert.equal("voice" in payload, false);
  assert.equal(payload.input, "Hello");
  assert.equal(payload.response_format, "mp3");
});

test("wraps pcm16 as a wav container", () => {
  const wav = wavFromPcm16Mono(new Uint8Array([1, 2, 3, 4]));
  assert.equal(Buffer.from(wav.subarray(0, 4)).toString("ascii"), "RIFF");
  assert.equal(Buffer.from(wav.subarray(8, 12)).toString("ascii"), "WAVE");
  assert.equal(wav.length, 48);
});
