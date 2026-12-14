"use client";

import { useEffect, useState } from "react";
import { useStudioStore } from "@/lib/store";
import { isOpenRouterVideoDownloadUrl, stripUrlApiKey } from "@/lib/strip-url-api-key";

export async function fetchAuthedObjectUrl(url: string, apiKey: string): Promise<string> {
  const safe = stripUrlApiKey(url);
  const headers: Record<string, string> = {};
  if (apiKey) headers["x-api-key"] = apiKey;
  const res = await fetch(safe, { credentials: "include", headers });
  if (!res.ok) throw new Error(`Failed to load media (${res.status})`);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

/**
 * Playable src for a <video>. OpenRouter download URLs are fetched with the
 * API key header and swapped for a blob URL. The blob is revoked on change/unmount.
 */
export function useAuthedObjectUrl(src: string | undefined): string | undefined {
  const apiKey = useStudioStore((s) => s.apiKey);
  const safe = src ? stripUrlApiKey(src) : undefined;
  const needsFetch = Boolean(safe && apiKey && isOpenRouterVideoDownloadUrl(safe));
  const [blobUrl, setBlobUrl] = useState<string | undefined>();
  const [trackedSrc, setTrackedSrc] = useState(safe);
  if (trackedSrc !== safe) {
    setTrackedSrc(safe);
    setBlobUrl(undefined);
  }

  useEffect(() => {
    if (!needsFetch || !safe || !apiKey) return;
    let cancelled = false;
    let created: string | undefined;
    fetchAuthedObjectUrl(safe, apiKey)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        created = url;
        setBlobUrl(url);
      })
      .catch(() => {
        if (!cancelled) setBlobUrl(undefined);
      });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [apiKey, needsFetch, safe]);

  if (!safe) return undefined;
  if (!needsFetch) return isOpenRouterVideoDownloadUrl(safe) ? undefined : safe;
  return blobUrl;
}

/** Download via a blob URL so the API key never appears on an href. */
export async function downloadAuthedMedia(src: string, filename: string): Promise<void> {
  const apiKey = useStudioStore.getState().apiKey;
  const safe = stripUrlApiKey(src);
  let href = safe;
  let created: string | undefined;
  if (isOpenRouterVideoDownloadUrl(safe)) {
    created = await fetchAuthedObjectUrl(safe, apiKey);
    href = created;
  } else if (safe.startsWith("blob:")) {
    const res = await fetch(safe);
    if (!res.ok) return;
    created = URL.createObjectURL(await res.blob());
    href = created;
  }
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  if (created) {
    const toRevoke = created;
    window.setTimeout(() => URL.revokeObjectURL(toRevoke), 2000);
  }
}

/** Resolve a same-origin video URL to something a <video> element can load without custom headers. */
export async function materializePlayableVideoUrl(
  videoUrl: string
): Promise<{ src: string; revoke?: () => void }> {
  const safe = stripUrlApiKey(videoUrl);
  if (!isOpenRouterVideoDownloadUrl(safe)) return { src: safe };
  const apiKey = useStudioStore.getState().apiKey;
  const src = await fetchAuthedObjectUrl(safe, apiKey);
  return { src, revoke: () => URL.revokeObjectURL(src) };
}
