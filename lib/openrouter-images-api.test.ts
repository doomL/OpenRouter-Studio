import assert from "node:assert/strict";
import test from "node:test";
import {
  buildImagesApiPayload,
  dataUrlFromImagesApiImage,
  parseImagesApiImages,
} from "./openrouter-images-api";

test("builds an Images API body with references, resolution, and n", () => {
  const payload = buildImagesApiPayload({
    model: "bytedance-seed/seedream-4.5",
    prompt: "a red panda",
    aspectRatio: "16:9",
    resolution: "2K",
    n: 4,
    referenceUrls: ["https://example.com/a.png"],
  });
  assert.equal(payload.model, "bytedance-seed/seedream-4.5");
  assert.equal(payload.response_format, "b64_json");
  assert.equal(payload.aspect_ratio, "16:9");
  assert.equal(payload.resolution, "2K");
  assert.equal(payload.n, 4);
  assert.deepEqual(payload.input_references, [
    { type: "image_url", image_url: { url: "https://example.com/a.png" } },
  ]);
});

test("omits n when a single image is requested", () => {
  const payload = buildImagesApiPayload({ model: "recraft/recraft-v3", prompt: "cat", n: 1 });
  assert.equal("n" in payload, false);
});

test("parses url and base64 image responses", () => {
  const images = parseImagesApiImages({
    data: [
      { url: "https://cdn.example/a.png", media_type: "image/png" },
      { b64_json: "aaaa", media_type: "image/webp" },
    ],
  });
  assert.equal(images.length, 2);
  assert.equal(dataUrlFromImagesApiImage(images[0]!), "https://cdn.example/a.png");
  assert.equal(dataUrlFromImagesApiImage(images[1]!), "data:image/webp;base64,aaaa");
});
