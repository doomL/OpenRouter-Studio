"use client";

import { memo, useCallback, useEffect, useMemo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useStudioStore } from "@/lib/store";
import { getNodeInputs } from "@/lib/execution";
import { ModelSelector } from "@/components/ui/ModelSelector";
import { HandleLabel } from "@/components/canvas/HandleLabel";
import { getCanvasSelectContentProps } from "@/lib/canvas-floating-props";
import { readJsonResponse } from "@/lib/read-json-response";
import { fetchWithRetry, STUDIO_FETCH_MAX_ATTEMPTS } from "@/lib/fetch-with-retry";
import { resolveSpeechFormat } from "@/lib/openrouter-speech";
import { NodeMediaHistoryButton } from "@/components/studio/NodeMediaHistoryButton";
import { pickInlineOrBlobUrl, studioBlobFetchUrl } from "@/lib/studio-node-media-url";

function SpeechNodeComponent({ id, data }: NodeProps) {
  const updateNodeData = useStudioStore((s) => s.updateNodeData);
  const setNodeOutput = useStudioStore((s) => s.setNodeOutput);
  const nodeOutput = useStudioStore((s) => s.nodeOutputs[id]);
  const edges = useStudioStore((s) => s.edges);
  const nodes = useStudioStore((s) => s.nodes);
  const nodeOutputs = useStudioStore((s) => s.nodeOutputs);
  const apiKey = useStudioStore((s) => s.apiKey);
  const models = useStudioStore((s) => s.models);

  const model = (data.model as string) || "";
  const nodeLabel = (data.label as string) || "Speech";
  const voice = (data.voice as string) || "";
  const format = (data.format as string) || "";

  const speechInfo = useMemo(
    () => models?.speech.find((m) => m.id === model)?.speech_generation,
    [models, model]
  );
  const voiceOptions = useMemo(() => speechInfo?.voices ?? [], [speechInfo]);
  const formatOptions = useMemo(
    () =>
      speechInfo?.responseFormats && speechInfo.responseFormats.length > 0
        ? speechInfo.responseFormats
        : ["mp3", "pcm", "wav"],
    [speechInfo]
  );

  useEffect(() => {
    if (voiceOptions.length === 0) return;
    if (!voice || !voiceOptions.includes(voice)) {
      updateNodeData(id, { voice: voiceOptions[0] });
    }
  }, [id, updateNodeData, voice, voiceOptions]);

  useEffect(() => {
    const resolved = resolveSpeechFormat(format || undefined, formatOptions);
    if (format !== resolved.responseFormat) {
      updateNodeData(id, { format: resolved.responseFormat });
    }
  }, [format, formatOptions, id, updateNodeData]);

  useEffect(() => {
    const audioUrl = pickInlineOrBlobUrl(
      data.generatedAudio as string | undefined,
      data.generatedAudioBlobId as string | undefined
    );
    if (audioUrl && !nodeOutput?.audio_url && nodeOutput?.status !== "loading") {
      setNodeOutput(id, { audio_url: audioUrl, status: "done" });
    }
  }, [
    data.generatedAudio,
    data.generatedAudioBlobId,
    id,
    nodeOutput?.audio_url,
    nodeOutput?.status,
    setNodeOutput,
  ]);

  const status = nodeOutput?.status || "idle";
  const borderColor =
    status === "loading"
      ? "border-yellow-500 animate-pulse"
      : status === "done"
        ? "border-green-500"
        : status === "error"
          ? "border-red-500"
          : "border-studio-node-border";

  const generate = useCallback(async () => {
    if (!model || !apiKey) return;
    setNodeOutput(id, {
      ...useStudioStore.getState().nodeOutputs[id],
      status: "loading",
      error: undefined,
    });

    try {
      const inputs = getNodeInputs(id, edges, nodeOutputs, nodes);
      const prompt = (inputs.prompt || inputs.text || "").trim();
      const info = useStudioStore
        .getState()
        .models?.speech.find((m) => m.id === model)?.speech_generation;
      const allowed = info?.responseFormats ?? [];
      const resolved = resolveSpeechFormat(format || undefined, allowed);
      let effectiveVoice = voice.trim();
      if (info && info.voices.length > 0) {
        if (!effectiveVoice || !info.voices.includes(effectiveVoice)) {
          effectiveVoice = info.voices[0] || "";
        }
      } else if (info?.voiceUnlisted && !effectiveVoice) {
        effectiveVoice = "";
      }

      const res = await fetchWithRetry(
        "/api/openrouter/speech",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
          },
          body: JSON.stringify({
            model,
            input: prompt,
            voice: effectiveVoice || undefined,
            response_format: resolved.responseFormat,
            allowedFormats: allowed,
            outputModality: "speech",
          }),
        },
        { maxAttempts: STUDIO_FETCH_MAX_ATTEMPTS }
      );

      const result = await readJsonResponse<{
        error?: unknown;
        audioDataUrl?: string;
        format?: string;
      }>(res);

      if (!res.ok) {
        const msg =
          typeof result.error === "string"
            ? result.error
            : result.error
              ? JSON.stringify(result.error)
              : `Speech request failed (HTTP ${res.status})`;
        throw new Error(msg);
      }
      if (!result.audioDataUrl) throw new Error("No audio returned by the model.");

      updateNodeData(id, {
        generatedAudio: result.audioDataUrl,
        format: result.format || resolved.responseFormat,
      });
      setNodeOutput(id, { audio_url: result.audioDataUrl, status: "done" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      setNodeOutput(id, {
        ...useStudioStore.getState().nodeOutputs[id],
        status: "error",
        error: msg,
      });
    }
  }, [apiKey, edges, format, id, model, nodeOutputs, nodes, setNodeOutput, updateNodeData, voice]);

  const handleDownload = useCallback(() => {
    if (!nodeOutput?.audio_url) return;
    const a = document.createElement("a");
    a.href = nodeOutput.audio_url;
    a.download = `${id}.${format || "mp3"}`;
    a.click();
  }, [format, id, nodeOutput?.audio_url]);

  const formatValue = formatOptions.includes(format) ? format : formatOptions[0];

  return (
    <div
      className={`min-w-[280px] rounded-lg border-2 ${borderColor} bg-studio-node shadow-lg relative`}
    >
      <div className="rounded-t-lg bg-violet-700 px-3 py-1.5 text-xs font-semibold text-white flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 min-w-0">
          {nodeLabel}
          <NodeMediaHistoryButton
            triggerClassName="h-6 w-6 p-0 text-violet-100 hover:text-white hover:bg-white/10"
            nodeId={id}
            kindFilter="generatedAudio"
            onRestore={(blobId) => {
              updateNodeData(id, {
                generatedAudio: undefined,
                generatedAudioBlobId: blobId,
              });
              setNodeOutput(id, {
                audio_url: studioBlobFetchUrl(blobId),
                status: "done",
              });
            }}
          />
        </span>
        <Input
          value={nodeLabel === "Speech" ? "" : nodeLabel}
          onChange={(e) => updateNodeData(id, { label: e.target.value || "Speech" })}
          placeholder="Label..."
          className="h-5 w-24 border-0 bg-transparent px-1 text-[10px] text-right text-violet-100 placeholder:text-violet-200/60 focus-visible:ring-0"
        />
      </div>

      <div className="space-y-2 p-3 nopan nodrag nowheel">
        <ModelSelector
          category="speech"
          value={model}
          onChange={(v) => {
            const info = useStudioStore
              .getState()
              .models?.speech.find((m) => m.id === v)?.speech_generation;
            updateNodeData(id, {
              model: v,
              voice: info?.voices[0] || "",
              format: info?.responseFormats[0] || "mp3",
            });
          }}
        />

        <div>
          <Label className="text-xs text-muted-foreground">
            Voice {voiceOptions.length > 0 && <span className="opacity-60">({voiceOptions.length})</span>}
          </Label>
          {voiceOptions.length > 0 ? (
            <Select
              value={voice && voiceOptions.includes(voice) ? voice : voiceOptions[0]}
              onValueChange={(v) => v && updateNodeData(id, { voice: v })}
            >
              <SelectTrigger className="h-7 text-xs bg-studio-node-input border-studio-node-border mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-[280px]" {...getCanvasSelectContentProps()}>
                {voiceOptions.map((item) => (
                  <SelectItem key={item} value={item} className="text-xs">
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <>
              <p className="text-[9px] text-muted-foreground/90 leading-snug mb-1 mt-1">
                This model does not publish a voice list. Leave empty to use the provider default, or type a voice id.
              </p>
              <Input
                value={voice}
                onChange={(e) => updateNodeData(id, { voice: e.target.value })}
                placeholder="voice id (optional)"
                className="h-7 text-xs bg-studio-node-input border-studio-node-border"
              />
            </>
          )}
        </div>

        <div>
          <Label className="text-xs text-muted-foreground">Output format</Label>
          <Select
            value={formatValue}
            onValueChange={(v) => v && updateNodeData(id, { format: v })}
          >
            <SelectTrigger className="h-7 text-xs bg-studio-node-input border-studio-node-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent {...getCanvasSelectContentProps()}>
              {formatOptions.map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <p className="text-[10px] text-muted-foreground leading-snug">
          Text to speech via POST /api/v1/audio/speech. Connect a prompt or LLM text. Music stays on Audio Gen.
        </p>

        <Button
          size="sm"
          className="w-full"
          onClick={generate}
          disabled={status === "loading" || !model}
        >
          {status === "loading" ? "Generating..." : "Generate"}
        </Button>

        {nodeOutput?.audio_url && (
          <div className="space-y-1">
            <audio controls src={nodeOutput.audio_url} className="w-full" />
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-[10px] w-full"
              onClick={handleDownload}
            >
              Download Audio
            </Button>
          </div>
        )}

        {nodeOutput?.error && (
          <div className="rounded bg-red-900/30 p-2 text-xs text-red-400">{nodeOutput.error}</div>
        )}
      </div>

      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: "40%" }}
        className="!w-3 !h-3 !bg-gray-400 !border-2 !border-gray-600"
      />
      <HandleLabel label="prompt" side="left" top="40%" />

      <Handle
        type="source"
        position={Position.Right}
        id="audio_url"
        className="!w-3 !h-3 !bg-violet-400 !border-2 !border-violet-600"
      />
      <HandleLabel label="audio out" side="right" top="50%" />
    </div>
  );
}

export const SpeechNode = memo(SpeechNodeComponent);
