import assert from "node:assert/strict";
import test from "node:test";
import { isGlbBuffer } from "./minimal-glb";
import { startThreeDMockServer } from "./openrouter-3d-mock";
import {
  buildThreeDSubmitPayload,
  downloadThreeDGlb,
  getThreeDJob,
  listThreeDModels,
  mapThreeDHttpError,
  OpenRouter3DError,
  pollThreeDJobUntilDone,
  submitThreeDJob,
  threeDJobId,
} from "./openrouter-3d";

test("builds a text-to-3D payload with optional controls", () => {
  const payload = buildThreeDSubmitPayload({
    model: "tencent/hy-3d-3.6",
    prompt: "A low-poly ceramic teacup",
    output_format: "glb",
    enable_pbr: true,
    face_count: 50000,
  });
  assert.equal(payload.model, "tencent/hy-3d-3.6");
  assert.equal(payload.prompt, "A low-poly ceramic teacup");
  assert.equal("image_url" in payload, false);
  assert.equal(payload.enable_pbr, true);
  assert.equal(payload.face_count, 50000);
  assert.equal(payload.output_format, "glb");
});

test("builds an image-to-3D payload with multi-view images", () => {
  const payload = buildThreeDSubmitPayload({
    model: "tencent/hy-3d-3.6",
    image_url: "https://example.com/front.png",
    images: [
      { role: "back_view", url: "https://example.com/back.png" },
      { role: "left_view", url: "https://example.com/left.png" },
    ],
    enable_pbr: false,
  });
  assert.equal(payload.image_url, "https://example.com/front.png");
  assert.equal("prompt" in payload, false);
  assert.deepEqual(payload.images, [
    { role: "back_view", url: "https://example.com/back.png" },
    { role: "left_view", url: "https://example.com/left.png" },
  ]);
});

test("rejects sending both prompt and image_url", () => {
  assert.throws(
    () =>
      buildThreeDSubmitPayload({
        model: "tencent/hy-3d-3.6",
        prompt: "a chair",
        image_url: "https://example.com/chair.png",
      }),
    (err: unknown) =>
      err instanceof OpenRouter3DError &&
      err.status === 400 &&
      /exactly one/i.test(err.message)
  );
});

test("rejects sending neither prompt nor image_url", () => {
  assert.throws(
    () => buildThreeDSubmitPayload({ model: "tencent/hy-3d-3.6" }),
    (err: unknown) => err instanceof OpenRouter3DError && err.status === 400
  );
});

test("maps HTTP 403 to a Global region error", () => {
  const msg = mapThreeDHttpError(403, "restricted");
  assert.match(msg, /Global data region/);
  assert.match(msg, /403/);
});

test("3D client talks to the mock API without paid calls", async () => {
  const mock = await startThreeDMockServer({ completeAfterPolls: 2 });
  const previous = process.env.OPENROUTER_API_BASE;
  process.env.OPENROUTER_API_BASE = mock.baseUrl;
  try {
    const models = await listThreeDModels("sk-or-test");
    assert.equal(models[0]?.id, "tencent/hy-3d-3.6");

    const submitted = await submitThreeDJob("sk-or-test", {
      model: "tencent/hy-3d-3.6",
      prompt: "A wooden stool",
    });
    const jobId = threeDJobId(submitted);
    assert.ok(jobId);

    const first = await getThreeDJob("sk-or-test", jobId);
    assert.equal(first.status, "in_progress");

    const done = await pollThreeDJobUntilDone("sk-or-test", jobId, {
      intervalMs: 1,
      timeoutMs: 2000,
      sleep: async () => {},
    });
    assert.equal(done.status, "completed");
    assert.ok(done.unsigned_urls?.[0]);

    const file = await downloadThreeDGlb("sk-or-test", done.unsigned_urls![0]!);
    assert.equal(isGlbBuffer(file.buffer), true);
    assert.equal(mock.signedAuthLeaks.length, 0);

    const imageJob = await submitThreeDJob("sk-or-test", {
      model: "tencent/hy-3d-3.6",
      image_url: "https://example.com/front.png",
      images: [{ role: "right_view", url: "https://example.com/right.png" }],
    });
    assert.ok(threeDJobId(imageJob));
  } finally {
    if (previous === undefined) delete process.env.OPENROUTER_API_BASE;
    else process.env.OPENROUTER_API_BASE = previous;
    await mock.close();
  }
});

test("polling surfaces failed and expired jobs", async () => {
  const mock = await startThreeDMockServer({ completeAfterPolls: 1 });
  const previous = process.env.OPENROUTER_API_BASE;
  process.env.OPENROUTER_API_BASE = mock.baseUrl;
  try {
    const failed = await submitThreeDJob("sk-or-test", {
      model: "tencent/hy-3d-3.6",
      prompt: "__fail__ broken mesh",
    });
    await assert.rejects(
      () =>
        pollThreeDJobUntilDone("sk-or-test", threeDJobId(failed), {
          intervalMs: 1,
          timeoutMs: 1000,
          sleep: async () => {},
        }),
      (err: unknown) =>
        err instanceof OpenRouter3DError && /failed/i.test(err.message)
    );

    const expired = await submitThreeDJob("sk-or-test", {
      model: "tencent/hy-3d-3.6",
      prompt: "__expire__ old mesh",
    });
    await assert.rejects(
      () =>
        pollThreeDJobUntilDone("sk-or-test", threeDJobId(expired), {
          intervalMs: 1,
          timeoutMs: 1000,
          sleep: async () => {},
        }),
      (err: unknown) =>
        err instanceof OpenRouter3DError && /expired/i.test(err.message)
    );
  } finally {
    if (previous === undefined) delete process.env.OPENROUTER_API_BASE;
    else process.env.OPENROUTER_API_BASE = previous;
    await mock.close();
  }
});

test("region-restricted keys receive a mapped 403", async () => {
  const mock = await startThreeDMockServer();
  const previous = process.env.OPENROUTER_API_BASE;
  process.env.OPENROUTER_API_BASE = mock.baseUrl;
  try {
    await assert.rejects(
      () => listThreeDModels("sk-or-region-restricted"),
      (err: unknown) =>
        err instanceof OpenRouter3DError &&
        err.status === 403 &&
        /Global data region/.test(err.message)
    );
  } finally {
    if (previous === undefined) delete process.env.OPENROUTER_API_BASE;
    else process.env.OPENROUTER_API_BASE = previous;
    await mock.close();
  }
});

test("download does not forward Authorization to the signed URL", async () => {
  const calls: Array<{ url: string; auth?: string }> = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: input, auth: headers.get("authorization") ?? undefined });
    if (input.includes("/content")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://cdn.example/signed.glb" },
      });
    }
    if (input === "https://cdn.example/signed.glb") {
      if (headers.get("authorization")) {
        return new Response("auth leaked", { status: 400 });
      }
      return new Response(Buffer.from("glTFxxxx"), {
        status: 200,
        headers: { "Content-Type": "model/gltf-binary" },
      });
    }
    return new Response("missing", { status: 404 });
  };

  const file = await downloadThreeDGlb(
    "sk-or-secret",
    "https://openrouter.ai/api/alpha/3d/job/content",
    fetchImpl
  );
  assert.equal(file.buffer.toString(), "glTFxxxx");
  assert.equal(calls[0]?.auth, "Bearer sk-or-secret");
  assert.equal(calls[1]?.url, "https://cdn.example/signed.glb");
  assert.equal(calls[1]?.auth, undefined);
});
