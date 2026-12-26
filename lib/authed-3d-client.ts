"use client";

import { useEffect, useState } from "react";
import { useStudioStore } from "@/lib/store";
import { stripUrlApiKey } from "@/lib/strip-url-api-key";

export function isStudioThreeDDownloadUrl(url: string): boolean {
  return url.includes("/api/openrouter/3d/download");
}

export async function fetchAuthedGlbObjectUrl(
  url: string,
  apiKey: string
): Promise<string> {
  const safe = stripUrlApiKey(url);
  const headers: Record<string, string> = {};
  if (apiKey) headers["x-api-key"] = apiKey;
  const res = await fetch(safe, { credentials: "include", headers });
  if (!res.ok) throw new Error(`Failed to load 3D model (${res.status})`);
  const blob = await res.blob();
  const typed =
    blob.type && blob.type !== "application/octet-stream"
      ? blob
      : new Blob([blob], { type: "model/gltf-binary" });
  return URL.createObjectURL(typed);
}

export function useAuthedGlbUrl(src: string | undefined): string | undefined {
  const apiKey = useStudioStore((s) => s.apiKey);
  const safe = src ? stripUrlApiKey(src) : undefined;
  const needsFetch = Boolean(
    safe &&
      (isStudioThreeDDownloadUrl(safe) ||
        safe.startsWith("/api/studio/blobs/") ||
        safe.startsWith("data:model/"))
  );
  const [blobUrl, setBlobUrl] = useState<string | undefined>();
  const [trackedSrc, setTrackedSrc] = useState(safe);
  if (trackedSrc !== safe) {
    setTrackedSrc(safe);
    setBlobUrl(undefined);
  }

  useEffect(() => {
    if (!safe) return;
    if (safe.startsWith("blob:")) {
      setBlobUrl(safe);
      return;
    }
    if (safe.startsWith("data:")) {
      let cancelled = false;
      fetch(safe)
        .then((r) => r.blob())
        .then((blob) => {
          if (cancelled) return;
          const typed = new Blob([blob], { type: "model/gltf-binary" });
          setBlobUrl(URL.createObjectURL(typed));
        })
        .catch(() => {
          if (!cancelled) setBlobUrl(undefined);
        });
      return () => {
        cancelled = true;
      };
    }
    if (!needsFetch) {
      setBlobUrl(safe);
      return;
    }
    let cancelled = false;
    let created: string | undefined;
    fetchAuthedGlbObjectUrl(safe, apiKey)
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
  return blobUrl;
}

export async function downloadAuthedGlb(src: string, filename: string): Promise<void> {
  const apiKey = useStudioStore.getState().apiKey;
  const safe = stripUrlApiKey(src);
  let href = safe;
  let created: string | undefined;
  if (
    isStudioThreeDDownloadUrl(safe) ||
    safe.startsWith("/api/studio/blobs/") ||
    safe.startsWith("data:")
  ) {
    if (safe.startsWith("data:")) {
      href = safe;
    } else {
      created = await fetchAuthedGlbObjectUrl(safe, apiKey);
      href = created;
    }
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
