"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useStudioStore } from "@/lib/store";
import { getImageRefInputs, getNodeInputs } from "@/lib/execution";
import { readJsonResponse } from "@/lib/read-json-response";
import { fetchWithRetry, STUDIO_FETCH_MAX_ATTEMPTS } from "@/lib/fetch-with-retry";
import { ClockIcon, BoxIcon, Maximize2Icon } from "lucide-react";
import { HandleLabel } from "@/components/canvas/HandleLabel";
import { getCanvasSelectContentProps } from "@/lib/canvas-floating-props";
import {
  pickInlineOrBlobUrl,
  studioBlobFetchUrl,
} from "@/lib/studio-node-media-url";
import { NodeMediaHistoryButton } from "@/components/studio/NodeMediaHistoryButton";
import { GlbViewer } from "@/components/canvas/nodes/GlbViewer";
import {
  downloadAuthedGlb,
  useAuthedGlbUrl,
} from "@/lib/authed-3d-client";
import {
  THREE_D_DEFAULT_MODEL,
  THREE_D_FACE_COUNT_MAX,
  THREE_D_FACE_COUNT_MIN,
  THREE_D_FALLBACK_MODELS,
  formatThreeDPriceLabel,
  openRouterThreeDDownloadPath,
  type ThreeDModel,
} from "@/lib/openrouter-3d";

const VIEW_HANDLES = [
  { id: "image_url", label: "image", top: "22%" },
  { id: "back_view", label: "back", top: "34%" },
  { id: "left_view", label: "left", top: "46%" },
  { id: "right_view", label: "right", top: "58%" },
] as const;

function ThreeDNodeComponent({ id, data }: NodeProps) {
  const updateNodeData = useStudioStore((s) => s.updateNodeData);
  const setNodeOutput = useStudioStore((s) => s.setNodeOutput);
  const nodeOutput = useStudioStore((s) => s.nodeOutputs[id]);
  const edges = useStudioStore((s) => s.edges);
  const nodes = useStudioStore((s) => s.nodes);
  const nodeOutputs = useStudioStore((s) => s.nodeOutputs);
  const apiKey = useStudioStore((s) => s.apiKey);
  const addCost = useStudioStore((s) => s.addCost);

  const model = (data.model as string) || THREE_D_DEFAULT_MODEL;
  const nodeLabel = (data.label as string) || "3D Generation";
  const enablePbr = (data.enablePbr as boolean) ?? false;
  const faceCount = (data.faceCount as number) || 50000;
  const outputFormat = (data.outputFormat as string) || "glb";

  const persistedModelUrl = pickInlineOrBlobUrl(
    data.outputModelDataUrl as string | undefined,
    data.outputModelDataUrlBlobId as string | undefined
  );
  const jobId = (data.threeDJobId as string) || "";
  const jobStatus = (data.threeDJobStatus as string) || "idle";
  const jobStartedAt = (data.threeDJobStartedAt as number) || 0;
  const jobError = (data.threeDJobError as string) || "";

  const [models, setModels] = useState<ThreeDModel[]>(THREE_D_FALLBACK_MODELS);
  const [elapsed, setElapsed] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!apiKey) {
      setModels(THREE_D_FALLBACK_MODELS);
      return;
    }
    fetchWithRetry(
      "/api/openrouter/3d/models",
      { headers: { "x-api-key": apiKey } },
      { maxAttempts: STUDIO_FETCH_MAX_ATTEMPTS }
    )
      .then(async (r) => readJsonResponse<{ data?: ThreeDModel[]; error?: string }>(r))
      .then((payload) => {
        if (payload.data?.length) setModels(payload.data);
        else setModels(THREE_D_FALLBACK_MODELS);
      })
      .catch(() => setModels(THREE_D_FALLBACK_MODELS));
  }, [apiKey]);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === model) ?? THREE_D_FALLBACK_MODELS[0],
    [models, model]
  );

  useEffect(() => {
    if (!persistedModelUrl || nodeOutput?.model_url) return;
    setNodeOutput(id, {
      ...useStudioStore.getState().nodeOutputs[id],
      model_url: persistedModelUrl,
      status: "done",
    });
  }, [id, nodeOutput?.model_url, persistedModelUrl, setNodeOutput]);

  const isPolling = jobStatus === "queued" || jobStatus === "in_progress" || jobStatus === "pending";
  const showGenerating = isPolling || nodeOutput?.status === "loading";

  const borderColor = showGenerating
    ? "border-yellow-500 animate-pulse"
    : nodeOutput?.status === "error" || jobStatus === "failed"
    ? "border-red-500"
    : jobStatus === "completed" || nodeOutput?.status === "done"
    ? "border-green-500"
    : "border-studio-node-border";

  const connectedViews = useMemo(() => {
    return getImageRefInputs(id, edges, nodeOutputs, nodes).filter((r) =>
      VIEW_HANDLES.some((h) => h.id === r.handle)
    );
  }, [id, edges, nodeOutputs, nodes]);

  useEffect(() => {
    if (!isPolling || !jobId) return;
    const startTime = jobStartedAt || Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);

    pollingRef.current = setInterval(async () => {
      try {
        const res = await fetchWithRetry(
          `/api/openrouter/3d?jobId=${encodeURIComponent(jobId)}`,
          { headers: { "x-api-key": apiKey } },
          { maxAttempts: STUDIO_FETCH_MAX_ATTEMPTS, baseDelayMs: 500 }
        );
        const result = await readJsonResponse<{
          status?: string;
          error?: string;
          usage?: { cost?: number };
        }>(res);

        if (result.status === "completed") {
          const persistRes = await fetch(
            `${openRouterThreeDDownloadPath(jobId)}&persist=1&nodeId=${encodeURIComponent(id)}`,
            {
              credentials: "include",
              headers: apiKey ? { "x-api-key": apiKey } : {},
            }
          );
          const contentType = persistRes.headers.get("content-type") || "";
          let modelUrl = openRouterThreeDDownloadPath(jobId);
          if (persistRes.ok && contentType.includes("application/json")) {
            const saved = (await persistRes.json()) as { url?: string; blobId?: string };
            if (saved.url) {
              modelUrl = saved.url;
              updateNodeData(id, {
                outputModelDataUrl: undefined,
                outputModelDataUrlBlobId: saved.blobId,
                threeDJobStatus: "completed",
                threeDJobError: undefined,
              });
            }
          } else if (persistRes.ok) {
            const blob = await persistRes.blob();
            const typed = new Blob([blob], { type: "model/gltf-binary" });
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(r.result as string);
              r.onerror = () => reject(new Error("read"));
              r.readAsDataURL(typed);
            });
            updateNodeData(id, {
              outputModelDataUrl: dataUrl,
              outputModelDataUrlBlobId: undefined,
              threeDJobStatus: "completed",
              threeDJobError: undefined,
            });
            modelUrl = dataUrl;
          } else {
            updateNodeData(id, { threeDJobStatus: "completed" });
          }
          setNodeOutput(id, { model_url: modelUrl, status: "done" });
          if (result.usage?.cost) addCost(result.usage.cost);
        } else if (result.status === "failed" || result.status === "expired") {
          const err = result.error || `3D generation ${result.status}`;
          updateNodeData(id, {
            threeDJobStatus: result.status,
            threeDJobError: err,
          });
          setNodeOutput(id, {
            ...useStudioStore.getState().nodeOutputs[id],
            status: "error",
            error: err,
          });
        } else {
          const next =
            result.status === "in_progress" ? "in_progress" : "queued";
          updateNodeData(id, { threeDJobStatus: next });
        }
      } catch {
        // Keep polling on network errors
      }
    }, 5000);

    return () => {
      clearInterval(timer);
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, [isPolling, jobId, jobStartedAt, apiKey, id, addCost, setNodeOutput, updateNodeData]);

  const generate = useCallback(async () => {
    if (!model || !apiKey) return;
    updateNodeData(id, {
      outputModelDataUrl: undefined,
      outputModelDataUrlBlobId: undefined,
      threeDJobError: undefined,
    });
    setNodeOutput(id, {
      ...nodeOutputs[id],
      status: "loading",
      error: undefined,
    });

    try {
      const inputs = getNodeInputs(id, edges, nodeOutputs, nodes);
      const refs = getImageRefInputs(id, edges, nodeOutputs, nodes);
      const imageUrl = refs.find((r) => r.handle === "image_url")?.url || inputs.image_url;
      const prompt = (inputs.prompt || "").trim();

      const body: Record<string, unknown> = {
        model,
        output_format: outputFormat || "glb",
        enable_pbr: enablePbr,
        face_count: faceCount,
      };

      if (imageUrl) {
        body.image_url = imageUrl;
        const extra = refs
          .filter((r) => r.handle !== "image_url")
          .map((r) => ({ role: r.handle, url: r.url }));
        if (extra.length > 0) body.images = extra;
      } else if (prompt) {
        body.prompt = prompt;
      } else {
        throw new Error("Connect a prompt for text-to-3D or an image for image-to-3D.");
      }

      const res = await fetchWithRetry(
        "/api/openrouter/3d",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
          },
          body: JSON.stringify(body),
        },
        { maxAttempts: STUDIO_FETCH_MAX_ATTEMPTS }
      );
      const result = await readJsonResponse<{
        error?: string;
        id?: string;
        generation_id?: string;
      }>(res);
      if (!res.ok || result.error) {
        throw new Error(result.error || `3D submission failed (${res.status})`);
      }
      const nextJobId = result.id || result.generation_id;
      if (!nextJobId) throw new Error("No job ID in response");

      updateNodeData(id, {
        threeDJobId: nextJobId,
        threeDJobStatus: "queued",
        threeDJobStartedAt: Date.now(),
        threeDJobError: undefined,
      });
      setElapsed(0);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      updateNodeData(id, { threeDJobStatus: "failed", threeDJobError: msg });
      setNodeOutput(id, {
        ...useStudioStore.getState().nodeOutputs[id],
        status: "error",
        error: msg,
      });
    }
  }, [
    id,
    model,
    apiKey,
    edges,
    nodes,
    nodeOutputs,
    enablePbr,
    faceCount,
    outputFormat,
    setNodeOutput,
    updateNodeData,
  ]);

  const previewSource = nodeOutput?.model_url || persistedModelUrl;
  const previewGlbUrl = useAuthedGlbUrl(previewSource);

  const formatTime = (s: number) =>
    `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;

  return (
    <div
      className={`min-w-[300px] max-w-[340px] rounded-lg border-2 ${borderColor} bg-studio-node shadow-lg relative`}
    >
      <div className="rounded-t-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 min-w-0">
          <BoxIcon className="size-3.5" />
          {nodeLabel}
          <NodeMediaHistoryButton
            nodeId={id}
            kindFilter="outputModelDataUrl"
            onRestore={(blobId) => {
              updateNodeData(id, {
                outputModelDataUrl: undefined,
                outputModelDataUrlBlobId: blobId,
              });
              setNodeOutput(id, {
                model_url: studioBlobFetchUrl(blobId),
                status: "done",
              });
            }}
          />
        </span>
        <Input
          value={nodeLabel === "3D Generation" ? "" : nodeLabel}
          onChange={(e) =>
            updateNodeData(id, { label: e.target.value || "3D Generation" })
          }
          placeholder="Label..."
          className="h-5 w-24 border-0 bg-transparent px-1 text-[10px] text-right text-indigo-100 placeholder:text-indigo-200/60 focus-visible:ring-0"
        />
      </div>
      <div className="space-y-2 p-3 nopan nodrag nowheel">
        <div className="flex items-center gap-1.5">
          <Badge variant="outline" className="text-[9px] border-indigo-400 text-indigo-300">
            Alpha
          </Badge>
          <span className="text-[9px] text-muted-foreground">
            {selectedModel ? formatThreeDPriceLabel(selectedModel) : "~$1.40 / gen"}
          </span>
        </div>

        <div>
          <Label className="text-xs text-muted-foreground">Model</Label>
          <Select
            value={model}
            onValueChange={(v) => v && updateNodeData(id, { model: v })}
          >
            <SelectTrigger className="h-7 text-xs bg-studio-node-input border-studio-node-border mt-1">
              <SelectValue placeholder="Select 3D model..." />
            </SelectTrigger>
            <SelectContent {...getCanvasSelectContentProps()}>
              {models.map((m) => (
                <SelectItem key={m.id} value={m.id} className="text-xs">
                  <div className="flex items-center justify-between gap-3 w-full">
                    <span className="truncate">{m.name || m.id}</span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {formatThreeDPriceLabel(m)}
                    </span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-0.5 text-[9px] text-muted-foreground truncate opacity-70">{model}</p>
        </div>

        <div>
          <Label className="text-xs text-muted-foreground">
            Face count ({faceCount.toLocaleString()})
          </Label>
          <Slider
            min={THREE_D_FACE_COUNT_MIN}
            max={THREE_D_FACE_COUNT_MAX}
            step={1000}
            value={[faceCount]}
            onValueChange={(v) => {
              const n = typeof v === "number" ? v : Array.isArray(v) ? v[0] : undefined;
              if (typeof n === "number") updateNodeData(id, { faceCount: n });
            }}
            className="mt-1"
          />
        </div>

        <div>
          <Label className="text-xs text-muted-foreground">Output format</Label>
          <Select
            value={outputFormat}
            onValueChange={(v) => v && updateNodeData(id, { outputFormat: v })}
          >
            <SelectTrigger className="h-7 text-xs bg-studio-node-input border-studio-node-border mt-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent {...getCanvasSelectContentProps()}>
              <SelectItem value="glb">glb</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <button
          type="button"
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
          onClick={() => updateNodeData(id, { enablePbr: !enablePbr })}
        >
          PBR materials: {enablePbr ? "On" : "Off"}
        </button>

        {connectedViews.length > 0 ? (
          <div className="flex gap-1.5 flex-wrap">
            {connectedViews.map((ref) => (
              <img
                key={ref.handle}
                src={ref.url}
                alt={ref.handle}
                title={ref.handle}
                className="h-10 w-10 rounded object-cover border border-studio-node-border"
              />
            ))}
          </div>
        ) : (
          <p className="text-[9px] text-muted-foreground leading-snug">
            Connect a prompt for text-to-3D, or an image for image-to-3D. Optional back, left, and right views.
          </p>
        )}

        <Button
          size="sm"
          className="w-full"
          onClick={generate}
          disabled={isPolling || nodeOutput?.status === "loading" || !model || !apiKey}
        >
          {isPolling ? (
            <span className="flex items-center gap-1.5">
              <ClockIcon className="size-3 animate-spin" />
              {formatTime(elapsed)} / ~4-8 min
            </span>
          ) : nodeOutput?.status === "loading" ? (
            "Submitting..."
          ) : (
            "Generate"
          )}
        </Button>

        {previewSource ? (
          <div className="mt-2 space-y-1">
            {previewGlbUrl ? (
              <GlbViewer src={previewGlbUrl} alt={nodeLabel} />
            ) : (
              <p className="text-[10px] text-muted-foreground">Loading 3D preview…</p>
            )}
            <div className="flex items-center justify-between gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-6 text-[10px]"
                onClick={() => setExpanded(true)}
                disabled={!previewGlbUrl}
              >
                <Maximize2Icon className="size-3" />
                Expand
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 text-[10px]"
                onClick={() =>
                  previewSource &&
                  void downloadAuthedGlb(previewSource, `${jobId || "model"}.glb`)
                }
              >
                Download GLB
              </Button>
            </div>
          </div>
        ) : null}

        {(jobError || nodeOutput?.error) && (
          <div className="mt-2 rounded bg-red-900/30 p-2 text-xs text-red-400">
            {jobError || nodeOutput?.error}
          </div>
        )}
      </div>

      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: "10%" }}
        className="!w-3 !h-3 !bg-gray-400 !border-2 !border-gray-600"
      />
      <HandleLabel label="prompt" side="left" top="10%" />

      {VIEW_HANDLES.map((h) => (
        <span key={h.id}>
          <Handle
            type="target"
            position={Position.Left}
            id={h.id}
            style={{ top: h.top }}
            className="!w-3 !h-3 !bg-green-500 !border-2 !border-green-700"
          />
          <HandleLabel label={h.label} side="left" top={h.top} />
        </span>
      ))}

      <Handle
        type="source"
        position={Position.Right}
        id="model_url"
        className="!w-3 !h-3 !bg-indigo-400 !border-2 !border-indigo-600"
      />
      <HandleLabel label="3d out" side="right" top="50%" />

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{nodeLabel}</DialogTitle>
          </DialogHeader>
          {previewGlbUrl ? (
            <GlbViewer
              src={previewGlbUrl}
              alt={nodeLabel}
              className="h-[480px] w-full rounded bg-[#111]"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export const ThreeDNode = memo(ThreeDNodeComponent);
