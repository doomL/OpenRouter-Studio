/**
 * Host checks for server-side fetches. Blocks private, loopback, link-local,
 * CGNAT, IPv6 unique-local, unspecified, and cloud metadata addresses,
 * including IPv4-mapped IPv6 and common numeric IP obfuscations.
 */

export class SafeFetchError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "SafeFetchError";
    this.status = status;
  }
}

export const IMAGE_FETCH_TIMEOUT_MS = 10_000;
export const IMAGE_FETCH_MAX_BYTES = 15 * 1024 * 1024;
export const IMAGE_FETCH_MAX_REDIRECTS = 3;

const METADATA_V4 = "169.254.169.254";

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    n = ((n << 8) | value) >>> 0;
  }
  return n;
}

function intToIpv4(value: number): string {
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ].join(".");
}

function inCidr(ip: number, base: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ip & mask) === (base >>> 0 & mask);
}

/** True for private, loopback, link-local, CGNAT, unspecified, and metadata IPv4. */
export function isBlockedIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value == null) return true;
  if (ip === METADATA_V4) return true;
  const ranges: Array<[string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.168.0.0", 16],
  ];
  return ranges.some(([base, prefix]) => inCidr(value, ipv4ToInt(base)!, prefix));
}

/**
 * inet_aton-style parser: decimal, hex (0x), octal (leading 0), and short forms
 * such as 127.1 or a single 32-bit integer.
 */
export function parseInetAton(host: string): string | null {
  const parts = host.split(".");
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (part.length === 0) return null;
    let n: number;
    if (/^0x[0-9a-f]+$/i.test(part)) n = parseInt(part, 16);
    else if (/^0[0-7]+$/.test(part)) n = parseInt(part, 8);
    else if (/^\d+$/.test(part)) n = parseInt(part, 10);
    else return null;
    if (!Number.isFinite(n) || n < 0) return null;
    nums.push(n);
  }
  const maxLast = 2 ** (32 - 8 * (nums.length - 1)) - 1;
  for (let i = 0; i < nums.length; i++) {
    const max = i === nums.length - 1 ? maxLast : 255;
    if (nums[i]! > max) return null;
  }
  let value = 0;
  if (nums.length === 1) value = nums[0]!;
  else if (nums.length === 2) value = ((nums[0]! << 24) >>> 0) + nums[1]!;
  else if (nums.length === 3) value = ((nums[0]! << 24) >>> 0) + (nums[1]! << 16) + nums[2]!;
  else value = ((nums[0]! << 24) >>> 0) + (nums[1]! << 16) + (nums[2]! << 8) + nums[3]!;
  return intToIpv4(value >>> 0);
}

function looksLikeIpv4Literal(host: string): boolean {
  return (
    /^[0-9.]+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host) ||
    /^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+)){0,3}$/i.test(host)
  );
}

function parseIpv6Groups(ip: string): number[] | null {
  let input = ip.toLowerCase();
  const zone = input.indexOf("%");
  if (zone !== -1) input = input.slice(0, zone);

  const lastColon = input.lastIndexOf(":");
  if (lastColon >= 0) {
    const tail = input.slice(lastColon + 1);
    if (tail.includes(".")) {
      const v4 = parseInetAton(tail);
      if (!v4) return null;
      const octets = v4.split(".").map((n) => Number(n));
      const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
      const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
      input = `${input.slice(0, lastColon)}:${hi}:${lo}`;
    }
  }

  const halves = input.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side.length === 0) return [];
    const groups = side.split(":");
    const nums: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
      nums.push(parseInt(group, 16));
    }
    return nums;
  };

  if (halves.length === 2) {
    const left = parseSide(halves[0]!);
    const right = parseSide(halves[1]!);
    if (!left || !right) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  const groups = parseSide(input);
  if (!groups || groups.length !== 8) return null;
  return groups;
}

function mappedIpv4FromGroups(groups: number[]): string | null {
  const prefixClear = groups.slice(0, 5).every((g) => g === 0);
  if (!prefixClear || groups[5] !== 0xffff) return null;
  const hi = groups[6]!;
  const lo = groups[7]!;
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

export function isBlockedIpv6(address: string): boolean {
  const groups = parseIpv6Groups(address);
  if (!groups) return true;
  const mapped = mappedIpv4FromGroups(groups);
  if (mapped) return isBlockedIpv4(mapped);
  if (groups.every((g) => g === 0)) return true;
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true;
  const first = groups[0]!;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80) return true;
  return false;
}

export type LiteralIp =
  | { kind: "ip"; address: string; family: 4 | 6 }
  | { kind: "name" }
  | { kind: "invalid" };

/** Classify a URL hostname. Obfuscated IPs are rewritten to canonical form. */
export function literalIp(hostname: string): LiteralIp {
  let host = hostname.trim().toLowerCase();
  if (!host) return { kind: "invalid" };
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  const zone = host.indexOf("%");
  if (zone !== -1) host = host.slice(0, zone);

  if (host.includes(":")) {
    const groups = parseIpv6Groups(host);
    if (!groups) return { kind: "invalid" };
    const mapped = mappedIpv4FromGroups(groups);
    if (mapped) return { kind: "ip", address: mapped, family: 4 };
    return {
      kind: "ip",
      address: groups.map((g) => g.toString(16)).join(":"),
      family: 6,
    };
  }

  if (looksLikeIpv4Literal(host)) {
    const v4 = parseInetAton(host);
    if (!v4) return { kind: "invalid" };
    return { kind: "ip", address: v4, family: 4 };
  }

  return { kind: "name" };
}

export function isBlockedIp(address: string): boolean {
  const parsed = literalIp(address);
  if (parsed.kind === "invalid") return true;
  if (parsed.kind === "name") return true;
  if (parsed.family === 4) return isBlockedIpv4(parsed.address);
  return isBlockedIpv6(parsed.address);
}

export function canonicalIp(address: string): { address: string; family: 4 | 6 } | null {
  const parsed = literalIp(address);
  if (parsed.kind !== "ip") return null;
  return { address: parsed.address, family: parsed.family };
}

export function ipsEqual(a: string, b: string): boolean {
  const left = canonicalIp(a);
  const right = canonicalIp(b);
  if (!left || !right) return false;
  return left.family === right.family && left.address === right.address;
}

export function parseHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SafeFetchError("Only http and https URLs are allowed");
  }
  if (url.username || url.password) {
    throw new SafeFetchError("URL is not allowed");
  }
  if (!url.hostname) {
    throw new SafeFetchError("URL is not allowed");
  }
  const literal = literalIp(url.hostname);
  if (literal.kind === "invalid" || (literal.kind === "ip" && isBlockedIp(literal.address))) {
    throw new SafeFetchError("URL is not allowed");
  }
  return url;
}
