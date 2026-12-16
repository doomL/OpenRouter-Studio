/** True when `url` points at our OpenRouter video proxy (with or without a query). */
export function isOpenRouterVideoDownloadUrl(url: string): boolean {
  const path = url.split("?")[0] ?? "";
  return path === "/api/openrouter/video/download" || path.endsWith("/api/openrouter/video/download");
}

/**
 * Drop a `key` query param from our video proxy, and drop any `key` whose value
 * looks like an OpenRouter secret (`sk-...`) so it cannot land in an href.
 */
export function stripUrlApiKey(url: string): string {
  const queryAt = url.indexOf("?");
  if (queryAt === -1) return url;
  const params = new URLSearchParams(url.slice(queryAt + 1));
  if (!params.has("key")) return url;
  const path = url.slice(0, queryAt);
  const value = params.get("key") ?? "";
  if (!isOpenRouterVideoDownloadUrl(path) && !value.startsWith("sk-")) return url;
  params.delete("key");
  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}

export function openRouterVideoDownloadPath(jobId: string, index: string | number = 0): string {
  const params = new URLSearchParams({
    jobId,
    index: String(index),
  });
  return `/api/openrouter/video/download?${params.toString()}`;
}

export function videoJobsLeakApiKey(jobs: unknown): boolean {
  if (!jobs || typeof jobs !== "object" || Array.isArray(jobs)) return false;
  return Object.values(jobs as Record<string, unknown>).some((job) => {
    if (!job || typeof job !== "object" || Array.isArray(job)) return false;
    const url = (job as { videoUrl?: unknown }).videoUrl;
    return typeof url === "string" && stripUrlApiKey(url) !== url;
  });
}

export function redactVideoJobMap<T>(jobs: T): T {
  if (!jobs || typeof jobs !== "object" || Array.isArray(jobs)) return jobs;
  const out: Record<string, unknown> = {};
  for (const [id, job] of Object.entries(jobs as Record<string, unknown>)) {
    if (!job || typeof job !== "object" || Array.isArray(job)) {
      out[id] = job;
      continue;
    }
    const copy = { ...(job as Record<string, unknown>) };
    if (typeof copy.videoUrl === "string") copy.videoUrl = stripUrlApiKey(copy.videoUrl);
    out[id] = copy;
  }
  return out as T;
}
