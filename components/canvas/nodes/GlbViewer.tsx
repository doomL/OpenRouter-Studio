"use client";

import { useEffect, useState } from "react";

type GlbViewerProps = {
  src: string;
  alt?: string;
  className?: string;
};

export function GlbViewer({ src, alt = "3D model", className }: GlbViewerProps) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    import("@google/model-viewer")
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the 3D viewer");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <p className="text-[10px] text-red-400" role="alert">
        {error}
      </p>
    );
  }

  if (!ready) {
    return (
      <div
        className={`flex items-center justify-center rounded bg-studio-node-input text-[10px] text-muted-foreground ${className ?? "h-[180px] w-full"}`}
      >
        Loading 3D viewer…
      </div>
    );
  }

  return (
    <model-viewer
      src={src}
      alt={alt}
      camera-controls
      touch-action="pan-y"
      shadow-intensity="0.6"
      exposure="1"
      className={className ?? "h-[180px] w-full rounded bg-[#1a1a1a]"}
      style={{
        width: "100%",
        height: className?.includes("h-[480px]") ? "480px" : "180px",
        backgroundColor: "#1a1a1a",
      }}
    />
  );
}
