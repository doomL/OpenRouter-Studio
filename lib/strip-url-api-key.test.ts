import assert from "node:assert/strict";
import test from "node:test";
import {
  openRouterVideoDownloadPath,
  redactVideoJobMap,
  stripUrlApiKey,
  videoJobsLeakApiKey,
} from "./strip-url-api-key";

test("video download path never includes an API key", () => {
  const path = openRouterVideoDownloadPath("job/1", 0);
  assert.equal(path.includes("key="), false);
  assert.match(path, /^\/api\/openrouter\/video\/download\?/);
  assert.equal(stripUrlApiKey(`${path}&key=sk-or-secret`), path);
});

test("strips sk- keys from any URL and redacts stored video jobs", () => {
  assert.equal(
    stripUrlApiKey("https://cdn.example/v.mp4?key=sk-or-abc&x=1"),
    "https://cdn.example/v.mp4?x=1"
  );
  assert.equal(stripUrlApiKey("https://cdn.example/v.mp4?key=public-id"), "https://cdn.example/v.mp4?key=public-id");
  const jobs = redactVideoJobMap({
    n1: { jobId: "j", videoUrl: "/api/openrouter/video/download?jobId=j&index=0&key=sk-or-abc" },
  });
  assert.equal(jobs.n1.videoUrl, "/api/openrouter/video/download?jobId=j&index=0");
  assert.equal(videoJobsLeakApiKey({ n1: { videoUrl: "/api/openrouter/video/download?jobId=j&key=sk-or-abc" } }), true);
  assert.equal(videoJobsLeakApiKey(jobs), false);
});
