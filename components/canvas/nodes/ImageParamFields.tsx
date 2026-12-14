"use client";

import { useEffect, useMemo } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getCanvasSelectContentProps } from "@/lib/canvas-floating-props";
import { useStudioStore } from "@/lib/store";
import type { ImageGenerationCapabilities } from "@/lib/models";

const FALLBACK_ASPECT_RATIOS = [
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "16:9",
  "9:16",
  "4:3",
  "4:5",
  "5:4",
  "21:9",
  "1:4",
  "4:1",
  "1:8",
  "8:1",
];

const FALLBACK_RESOLUTIONS = ["0.5K", "1K", "2K", "4K"];

export type ImageRequestFields = {
  imageApi: "images" | "chat";
  aspectRatio?: string;
  resolution?: string;
  n?: number;
  acceptsReferences: boolean;
};

export function resolveImageRequest(
  caps: ImageGenerationCapabilities | undefined,
  aspectRatio: string,
  resolution: string,
  count: number
): ImageRequestFields & {
  aspectOptions: string[];
  resolutionOptions: string[];
  nMax: number;
  showCount: boolean;
} {
  const imageApi = caps?.api ?? "chat";
  const aspectOptions =
    caps && caps.aspectRatios.length > 0
      ? caps.aspectRatios
      : imageApi === "chat"
        ? FALLBACK_ASPECT_RATIOS
        : [];
  const resolutionOptions =
    caps && caps.resolutions.length > 0
      ? caps.resolutions
      : imageApi === "chat"
        ? FALLBACK_RESOLUTIONS
        : [];
  const nMax = imageApi === "images" ? Math.max(1, caps?.nMax ?? 1) : 1;
  const safeCount = Number.isFinite(count) ? count : 1;
  return {
    imageApi,
    aspectRatio: aspectOptions.includes(aspectRatio) ? aspectRatio : undefined,
    resolution: resolutionOptions.includes(resolution) ? resolution : undefined,
    n: imageApi === "images" && safeCount > 1 ? Math.min(nMax, Math.floor(safeCount)) : undefined,
    acceptsReferences: imageApi === "chat" || (caps?.referenceMax != null && caps.referenceMax > 0),
    aspectOptions,
    resolutionOptions,
    nMax,
    showCount: imageApi === "images" && nMax > 1,
  };
}

export function useImageRequestFields(
  modelId: string,
  aspectRatio: string,
  resolution: string,
  count: number
) {
  const caps = useStudioStore((s) => s.models?.image.find((m) => m.id === modelId)?.image_generation);
  return useMemo(
    () => resolveImageRequest(caps, aspectRatio, resolution, count),
    [aspectRatio, caps, count, resolution]
  );
}

export function ImageParamFields({
  modelId,
  aspectRatio,
  resolution,
  count,
  onAspectRatio,
  onResolution,
  onCount,
}: {
  modelId: string;
  aspectRatio: string;
  resolution: string;
  count: number;
  onAspectRatio: (value: string) => void;
  onResolution: (value: string) => void;
  onCount: (value: number) => void;
}) {
  const fields = useImageRequestFields(modelId, aspectRatio, resolution, count);

  useEffect(() => {
    if (fields.aspectOptions.length > 0 && !fields.aspectOptions.includes(aspectRatio)) {
      const next = fields.aspectOptions.includes("1:1") ? "1:1" : fields.aspectOptions[0];
      if (next) onAspectRatio(next);
    }
  }, [aspectRatio, fields.aspectOptions, onAspectRatio]);

  useEffect(() => {
    if (fields.resolutionOptions.length > 0 && !fields.resolutionOptions.includes(resolution)) {
      const next = fields.resolutionOptions.includes("1K") ? "1K" : fields.resolutionOptions[0];
      if (next) onResolution(next);
    }
  }, [fields.resolutionOptions, onResolution, resolution]);

  useEffect(() => {
    if (count > fields.nMax) onCount(fields.nMax);
    if (count < 1) onCount(1);
  }, [count, fields.nMax, onCount]);

  const aspectValue = fields.aspectOptions.includes(aspectRatio)
    ? aspectRatio
    : fields.aspectOptions[0];
  const resolutionValue = fields.resolutionOptions.includes(resolution)
    ? resolution
    : fields.resolutionOptions[0];

  return (
    <>
      {modelId ? (
        <p className="text-[9px] text-muted-foreground/90 leading-snug">
          {fields.imageApi === "images"
            ? "Image-only model: POST /api/v1/images."
            : "Multimodal model: chat completions with image output."}
        </p>
      ) : null}
      {fields.aspectOptions.length > 0 && aspectValue && (
        <div>
          <Label className="text-xs text-muted-foreground">Aspect Ratio</Label>
          <Select value={aspectValue} onValueChange={(v) => v && onAspectRatio(v)}>
            <SelectTrigger className="h-7 text-xs bg-studio-node-input border-studio-node-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-[240px]" {...getCanvasSelectContentProps()}>
              {fields.aspectOptions.map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {fields.resolutionOptions.length > 0 && resolutionValue && (
        <div>
          <Label className="text-xs text-muted-foreground">Resolution</Label>
          <Select value={resolutionValue} onValueChange={(v) => v && onResolution(v)}>
            <SelectTrigger className="h-7 text-xs bg-studio-node-input border-studio-node-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent {...getCanvasSelectContentProps()}>
              {fields.resolutionOptions.map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {fields.showCount && (
        <div>
          <Label className="text-xs text-muted-foreground">Images (n)</Label>
          <Select
            value={String(Math.min(Math.max(count, 1), fields.nMax))}
            onValueChange={(v) => v && onCount(Number(v))}
          >
            <SelectTrigger className="h-7 text-xs bg-studio-node-input border-studio-node-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent {...getCanvasSelectContentProps()}>
              {Array.from({ length: fields.nMax }, (_, i) => String(i + 1)).map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </>
  );
}
