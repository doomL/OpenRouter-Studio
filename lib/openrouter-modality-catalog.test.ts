import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAudioCatalog,
  buildImageCatalog,
  buildSpeechCatalog,
  buildTranscriptionCatalog,
  isHiddenCatalogModel,
} from "./openrouter-modality-catalog";

test("hides batch variants, openrouter routers, and alias ids", () => {
  assert.equal(isHiddenCatalogModel("google/gemini-3.1-flash-image:batch"), true);
  assert.equal(isHiddenCatalogModel("openrouter/auto"), true);
  assert.equal(isHiddenCatalogModel("openrouter/auto-beta"), true);
  assert.equal(isHiddenCatalogModel("~google/gemini-hydrogen-latest"), true);
  assert.equal(isHiddenCatalogModel("black-forest-labs/flux-3-1-image"), false);
  assert.equal(isHiddenCatalogModel("bytedance-seed/seedream-4.5:free"), false);
});

test("routes image-only models to the images API and text+image models to chat", () => {
  const images = buildImageCatalog(
    [
      {
        id: "black-forest-labs/flux-3-1-image",
        name: "FLUX",
        architecture: { input_modalities: ["text"], output_modalities: ["image"] },
        pricing: { prompt: "0", completion: "0", image_token: "0.000002" },
      },
      {
        id: "google/gemini-2.5-flash-image",
        name: "Gemini image",
        architecture: { input_modalities: ["text", "image"], output_modalities: ["image", "text"] },
        pricing: { prompt: "0.0000003", completion: "0" },
      },
      {
        id: "openai/gpt-image-2:batch",
        name: "batch",
        architecture: { output_modalities: ["image"] },
      },
      {
        id: "openrouter/auto",
        name: "Auto",
        architecture: { output_modalities: ["image", "text"] },
      },
    ],
    [
      {
        id: "black-forest-labs/flux-3-1-image",
        name: "FLUX",
        architecture: { output_modalities: ["image"] },
        supported_parameters: {
          aspect_ratio: { type: "enum", values: ["1:1", "16:9"] },
          resolution: { type: "enum", values: ["1K", "2K"] },
          n: { type: "integer", min: 1, max: 4 },
          input_references: { type: "range", min: 0, max: 8 },
        },
      },
      {
        id: "google/gemini-2.5-flash-image",
        name: "Gemini image",
        supported_parameters: {
          aspect_ratio: { type: "enum", values: ["1:1"] },
          n: { type: "range", min: 1, max: 1 },
        },
      },
    ]
  );

  assert.equal(images.length, 2);
  const flux = images.find((m) => m.id.startsWith("black-forest"));
  assert.equal(flux?.image_generation?.api, "images");
  assert.deepEqual(flux?.image_generation?.aspectRatios, ["1:1", "16:9"]);
  assert.equal(flux?.image_generation?.nMax, 4);
  assert.equal(flux?.image_generation?.referenceMax, 8);
  assert.equal(flux?.priceLabel?.includes("/M"), true);

  const gemini = images.find((m) => m.id.startsWith("google/"));
  assert.equal(gemini?.image_generation?.api, "chat");
  assert.equal(gemini?.image_generation?.nMax, 1);
});

test("reads speech voices from supported_parameters.voice and supported_voices", () => {
  const speech = buildSpeechCatalog(
    [
      {
        id: "elevenlabs/eleven-v3",
        name: "Eleven v3",
        architecture: { output_modalities: ["speech"] },
        supported_voices: ["george", "sarah"],
        pricing: { prompt: "0.00002", completion: "0" },
      },
      {
        id: "fish-audio/s3-pro:free",
        name: "Fish free",
        architecture: { output_modalities: ["speech"] },
        supported_voices: null,
      },
    ],
    [
      {
        id: "elevenlabs/eleven-v3",
        name: "Eleven v3",
        output_modalities: [
          {
            type: "speech",
            supported_parameters: {
              voice: { type: "enum", values: ["george", "sarah"] },
              response_format: { type: "enum", values: ["mp3", "pcm"] },
            },
          },
        ],
      },
    ]
  );
  assert.equal(speech.length, 2);
  assert.deepEqual(speech[0]?.speech_generation?.voices, ["george", "sarah"]);
  assert.deepEqual(speech[0]?.supported_tts_voices, ["george", "sarah"]);
  assert.deepEqual(speech[0]?.speech_generation?.responseFormats, ["mp3", "pcm"]);
  assert.equal(speech[1]?.speech_generation?.voiceUnlisted, true);
  assert.ok(speech[1]?.speech_generation?.responseFormats.includes("mp3"));
});

test("keeps generative audio separate from speech and splits transcription apis", () => {
  const audio = buildAudioCatalog([
    {
      id: "google/lyria-3-pro-preview",
      name: "Lyria",
      architecture: { output_modalities: ["text", "audio"], input_modalities: ["text"] },
    },
    {
      id: "elevenlabs/eleven-v3",
      name: "Eleven",
      architecture: { output_modalities: ["speech"], input_modalities: ["text"] },
    },
  ]);
  assert.deepEqual(audio.map((m) => m.id), ["google/lyria-3-pro-preview"]);

  const transcribe = buildTranscriptionCatalog(
    [
      {
        id: "openai/whisper-large-v3",
        name: "Whisper",
        architecture: { input_modalities: ["audio"], output_modalities: ["transcription"] },
      },
    ],
    [
      { id: "openai/whisper-large-v3", name: "Whisper" },
      { id: "openai/gpt-4o-transcribe", name: "GPT-4o Transcribe" },
      { id: "mistralai/voxtral-mini-transcribe-3-0:batch", name: "batch" },
    ],
    [
      {
        id: "google/gemini-3.5-flash",
        name: "Gemini",
        architecture: { input_modalities: ["text", "audio"], output_modalities: ["text"] },
      },
      {
        id: "openai/gpt-audio",
        name: "GPT Audio",
        architecture: { input_modalities: ["text", "audio"], output_modalities: ["text", "audio"] },
      },
    ]
  );
  assert.deepEqual(
    transcribe.map((m) => `${m.id}:${m.transcription_api}`),
    [
      "openai/whisper-large-v3:transcriptions",
      "openai/gpt-4o-transcribe:transcriptions",
      "google/gemini-3.5-flash:chat",
      "openai/gpt-audio:chat",
    ]
  );
});
