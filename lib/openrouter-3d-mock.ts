import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createMinimalGlb } from "@/lib/minimal-glb";

type MockJob = {
  id: string;
  model: string;
  status: "queued" | "in_progress" | "completed" | "failed" | "expired";
  polls: number;
  fail?: boolean;
  expire?: boolean;
  prompt?: string;
  image_url?: string;
};

export type ThreeDMockServer = {
  baseUrl: string;
  close: () => Promise<void>;
  signedAuthLeaks: string[];
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function bearer(req: IncomingMessage): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) return null;
  return h.slice("Bearer ".length).trim() || null;
}

/**
 * Local OpenRouter 3D Alpha mock. Completes jobs without calling paid APIs
 * and returns a valid GLB through a signed redirect that rejects Authorization.
 */
export async function startThreeDMockServer(opts?: {
  port?: number;
  completeAfterPolls?: number;
}): Promise<ThreeDMockServer> {
  const jobs = new Map<string, MockJob>();
  const signedAuthLeaks: string[] = [];
  const glb = createMinimalGlb();
  const completeAfterPolls = opts?.completeAfterPolls ?? 1;
  let seq = 0;

  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host || "127.0.0.1";
      const url = new URL(req.url || "/", `http://${host}`);
      const path = url.pathname;

      if (path.startsWith("/signed/")) {
        if (req.headers.authorization) {
          signedAuthLeaks.push(path);
          sendJson(res, 400, {
            error: "Signed download URL must not receive Authorization",
          });
          return;
        }
        res.writeHead(200, {
          "Content-Type": "model/gltf-binary",
          "Content-Length": glb.length,
        });
        res.end(glb);
        return;
      }

      const key = bearer(req);
      if (!key) {
        sendJson(res, 401, { error: "Missing API key" });
        return;
      }
      if (key.includes("region-restricted") || key.includes("eu-region")) {
        sendJson(res, 403, {
          error: "Key is restricted to a non-Global data region",
        });
        return;
      }

      if (req.method === "GET" && path === "/api/alpha/3d/models") {
        sendJson(res, 200, {
          data: [
            {
              id: "tencent/hy-3d-3.6",
              name: "Tencent: HY 3D 3.6",
              description: "Mock Hunyuan3D 3.6",
              max_prompt_characters: 1024,
              pricing: { request: "1.4", image_request: "1.3" },
              supported_parameters: {
                output_format: { type: "enum", values: ["glb"], default: "glb" },
                face_count: { type: "range", min: 3000, max: 1500000 },
                enable_pbr: { type: "boolean" },
                images: { type: "boolean" },
              },
            },
          ],
        });
        return;
      }

      if (req.method === "POST" && path === "/api/alpha/3d") {
        const raw = await readBody(req);
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          sendJson(res, 400, { error: "Invalid JSON" });
          return;
        }
        const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
        const imageUrl =
          typeof body.image_url === "string" ? body.image_url.trim() : "";
        if ((prompt && imageUrl) || (!prompt && !imageUrl)) {
          sendJson(res, 400, {
            error: "Send exactly one of prompt or image_url",
          });
          return;
        }
        seq += 1;
        const id = `3d-mock-${seq}`;
        jobs.set(id, {
          id,
          model: typeof body.model === "string" ? body.model : "tencent/hy-3d-3.6",
          status: "queued",
          polls: 0,
          fail: prompt.includes("__fail__") || imageUrl.includes("__fail__"),
          expire: prompt.includes("__expire__"),
          prompt: prompt || undefined,
          image_url: imageUrl || undefined,
        });
        sendJson(res, 202, {
          id,
          generation_id: id,
          polling_url: `http://${host}/api/alpha/3d/${id}`,
        });
        return;
      }

      const pollMatch = /^\/api\/alpha\/3d\/([^/]+)$/.exec(path);
      if (req.method === "GET" && pollMatch) {
        const id = decodeURIComponent(pollMatch[1]!);
        const job = jobs.get(id);
        if (!job) {
          sendJson(res, 404, { error: "Job not found" });
          return;
        }
        job.polls += 1;
        if (job.fail) job.status = "failed";
        else if (job.expire) job.status = "expired";
        else if (job.polls < completeAfterPolls) job.status = "in_progress";
        else job.status = "completed";

        const payload: Record<string, unknown> = {
          id: job.id,
          generation_id: job.id,
          polling_url: `http://${host}/api/alpha/3d/${job.id}`,
          model: job.model,
          status: job.status,
        };
        if (job.status === "failed") payload.error = "Mock generation failed";
        if (job.status === "expired") payload.error = "Mock artifact expired";
        if (job.status === "completed") {
          payload.unsigned_urls = [
            `http://${host}/api/alpha/3d/${job.id}/content`,
          ];
          payload.usage = { cost: job.image_url ? 1.3 : 1.4, is_byok: false };
        }
        sendJson(res, 200, payload);
        return;
      }

      const contentMatch = /^\/api\/alpha\/3d\/([^/]+)\/content$/.exec(path);
      if (req.method === "GET" && contentMatch) {
        const id = decodeURIComponent(contentMatch[1]!);
        const job = jobs.get(id);
        if (!job || job.status !== "completed") {
          sendJson(res, 404, { error: "Artifact not available" });
          return;
        }
        res.writeHead(302, {
          Location: `http://${host}/signed/${id}`,
        });
        res.end();
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (e) {
      sendJson(res, 500, {
        error: e instanceof Error ? e.message : "Mock server error",
      });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(opts?.port ?? 0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Mock server failed to bind");
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/api`,
    signedAuthLeaks,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
