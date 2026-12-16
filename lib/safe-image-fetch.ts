import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { IncomingMessage } from "node:http";
import {
  IMAGE_FETCH_MAX_BYTES,
  IMAGE_FETCH_MAX_REDIRECTS,
  IMAGE_FETCH_TIMEOUT_MS,
  SafeFetchError,
  canonicalIp,
  ipsEqual,
  isBlockedIp,
  literalIp,
  parseHttpUrl,
} from "@/lib/ssrf-guard";

export interface PublicImage {
  bytes: Buffer;
  contentType: string;
}

function headerOne(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function resolvePublicAddress(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const literal = literalIp(hostname);
  if (literal.kind === "invalid") {
    throw new SafeFetchError("URL is not allowed");
  }
  if (literal.kind === "ip") {
    if (isBlockedIp(literal.address)) throw new SafeFetchError("URL is not allowed");
    return { address: literal.address, family: literal.family };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new SafeFetchError("Could not resolve host");
  }
  if (records.length === 0) throw new SafeFetchError("Could not resolve host");

  for (const record of records) {
    if (isBlockedIp(record.address)) throw new SafeFetchError("URL is not allowed");
  }

  const pinned = canonicalIp(records[0]!.address);
  if (!pinned) throw new SafeFetchError("URL is not allowed");
  return pinned;
}

function pinnedLookup(address: string, family: 4 | 6): LookupFunction {
  return ((
    _hostname: string,
    options: unknown,
    callback: (err: NodeJS.ErrnoException | null, address: unknown, family?: number) => void
  ) => {
    const all = Boolean(options && typeof options === "object" && "all" in options && (options as { all?: boolean }).all);
    if (all) {
      callback(null, [{ address, family }]);
      return;
    }
    callback(null, address, family);
  }) as LookupFunction;
}

function requestPinned(
  target: URL,
  pinned: { address: string; family: 4 | 6 },
  signal: AbortSignal
): Promise<{ status: number; headers: IncomingMessage["headers"]; stream: IncomingMessage; remoteAddress?: string }> {
  const lib = target.protocol === "https:" ? https : http;
  const path = `${target.pathname}${target.search}`;
  const port = target.port
    ? Number(target.port)
    : target.protocol === "https:"
      ? 443
      : 80;

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        agent: false,
        protocol: target.protocol,
        hostname: pinned.address,
        port,
        path,
        method: "GET",
        family: pinned.family,
        // Pin the dial. Happy Eyeballs would otherwise resolve the name again.
        autoSelectFamily: false,
        servername: isIP(target.hostname) ? undefined : target.hostname,
        lookup: pinnedLookup(pinned.address, pinned.family),
        headers: {
          Host: target.host,
          Accept: "image/*",
          "User-Agent": "OpenRouterStudio/1.0",
        },
        signal,
      } as http.RequestOptions,
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          stream: res,
          remoteAddress: res.socket?.remoteAddress,
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function readLimited(stream: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        stream.destroy();
        throw new SafeFetchError("Image exceeds 15 MB limit", 413);
      }
      chunks.push(buf);
    }
  } catch (error) {
    stream.destroy();
    throw error;
  }
  return Buffer.concat(chunks);
}

function assertConnectedToPinned(remoteAddress: string | undefined, pinnedAddress: string) {
  if (!remoteAddress || isBlockedIp(remoteAddress) || !ipsEqual(remoteAddress, pinnedAddress)) {
    throw new SafeFetchError("URL is not allowed");
  }
}

/**
 * Fetch an image from a public http(s) URL.
 * DNS is checked before connect, the socket is pinned to that address, and the
 * peer address is checked again. Redirects are followed manually (max 3).
 */
export async function fetchPublicImage(rawUrl: string, parentSignal?: AbortSignal): Promise<PublicImage> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), IMAGE_FETCH_TIMEOUT_MS);
  const signal = parentSignal ? AbortSignal.any([parentSignal, timeout.signal]) : timeout.signal;

  try {
    let current = parseHttpUrl(rawUrl);
    for (let redirects = 0; ; redirects++) {
      const pinned = await resolvePublicAddress(current.hostname);
      const response = await requestPinned(current, pinned, signal);
      try {
        assertConnectedToPinned(response.remoteAddress, pinned.address);
      } catch (error) {
        response.stream.destroy();
        throw error;
      }

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        response.stream.resume();
        response.stream.destroy();
        if (redirects >= IMAGE_FETCH_MAX_REDIRECTS) {
          throw new SafeFetchError("Too many redirects");
        }
        const location = headerOne(response.headers.location);
        if (!location) throw new SafeFetchError("Redirect missing location");
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new SafeFetchError("Invalid URL");
        }
        current = parseHttpUrl(next.toString());
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        response.stream.resume();
        response.stream.destroy();
        throw new SafeFetchError(`Failed to fetch image: ${response.status}`, 502);
      }

      const contentType = headerOne(response.headers["content-type"]).split(";")[0]!.trim().toLowerCase();
      if (!contentType.startsWith("image/")) {
        response.stream.destroy();
        throw new SafeFetchError("Only image content is allowed", 415);
      }

      const declared = Number(headerOne(response.headers["content-length"]));
      if (Number.isFinite(declared) && declared > IMAGE_FETCH_MAX_BYTES) {
        response.stream.destroy();
        throw new SafeFetchError("Image exceeds 15 MB limit", 413);
      }

      const bytes = await readLimited(response.stream, IMAGE_FETCH_MAX_BYTES);
      return { bytes, contentType };
    }
  } finally {
    clearTimeout(timer);
  }
}
