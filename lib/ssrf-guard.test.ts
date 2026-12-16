import assert from "node:assert/strict";
import test from "node:test";
import { lookup } from "node:dns/promises";
import {
  IMAGE_FETCH_MAX_BYTES,
  IMAGE_FETCH_MAX_REDIRECTS,
  IMAGE_FETCH_TIMEOUT_MS,
  SafeFetchError,
  isBlockedIp,
  isBlockedIpv4,
  literalIp,
  parseHttpUrl,
  parseInetAton,
} from "./ssrf-guard";
import { resolvePublicAddress } from "./safe-image-fetch";

test("blocks private, loopback, link-local, CGNAT, unspecified, and metadata IPv4", () => {
  const blocked = [
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "100.64.0.0",
    "100.127.255.255",
  ];
  for (const ip of blocked) {
    assert.equal(isBlockedIpv4(ip), true, ip);
    assert.equal(isBlockedIp(ip), true, ip);
  }
});

test("allows public IPv4 just outside the blocked ranges", () => {
  const allowed = ["8.8.8.8", "1.1.1.1", "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1", "11.0.0.1", "192.167.1.1"];
  for (const ip of allowed) {
    assert.equal(isBlockedIpv4(ip), false, ip);
    assert.equal(isBlockedIp(ip), false, ip);
  }
});

test("blocks unique-local, link-local, loopback, and unspecified IPv6", () => {
  const blocked = ["::", "::1", "fc00::1", "fd12:3456::1", "fd00:ec2::254", "fe80::1", "fe80::abcd:1"];
  for (const ip of blocked) assert.equal(isBlockedIp(ip), true, ip);
});

test("blocks metadata and private addresses in IPv4-mapped IPv6", () => {
  const blocked = [
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "0:0:0:0:0:ffff:169.254.169.254",
    "::ffff:127.0.0.1",
    "::ffff:10.1.2.3",
    "::ffff:192.168.0.1",
    "::ffff:100.64.0.1",
  ];
  for (const ip of blocked) assert.equal(isBlockedIp(ip), true, ip);
  assert.equal(isBlockedIp("::ffff:8.8.8.8"), false);
  assert.equal(isBlockedIp("::ffff:a9fe:a9ff"), true);
});

test("allows a public IPv6 address", () => {
  assert.equal(isBlockedIp("2606:4700:4700::1111"), false);
});

test("rewrites obfuscated IPv4 literals and blocks loopback forms", () => {
  assert.equal(parseInetAton("2130706433"), "127.0.0.1");
  assert.equal(parseInetAton("127.1"), "127.0.0.1");
  assert.equal(parseInetAton("0x7f000001"), "127.0.0.1");
  assert.equal(parseInetAton("0177.0.0.1"), "127.0.0.1");
  for (const host of ["2130706433", "127.1", "0x7f000001", "0177.0.0.1"]) {
    const parsed = literalIp(host);
    assert.equal(parsed.kind, "ip");
    if (parsed.kind === "ip") {
      assert.equal(parsed.address, "127.0.0.1");
      assert.equal(isBlockedIp(parsed.address), true);
    }
  }
});

test("parseHttpUrl allows only http(s) and rejects blocked hosts", () => {
  assert.equal(parseHttpUrl("https://example.com/a.png").hostname, "example.com");
  assert.equal(parseHttpUrl("http://example.com/a.png").protocol, "http:");
  for (const raw of [
    "file:///etc/passwd",
    "ftp://example.com/a",
    "http://127.0.0.1/x",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/x",
    "http://2130706433/",
    "http://user:pass@example.com/",
    "not a url",
  ]) {
    assert.throws(() => parseHttpUrl(raw), SafeFetchError, raw);
  }
});

test("resolvePublicAddress blocks literal metadata and loopback without using them as a connect target", async () => {
  await assert.rejects(resolvePublicAddress("169.254.169.254"), (error: unknown) => {
    assert.ok(error instanceof SafeFetchError);
    assert.match(error.message, /not allowed/);
    return true;
  });
  await assert.rejects(resolvePublicAddress("::ffff:169.254.169.254"), SafeFetchError);
  await assert.rejects(resolvePublicAddress("127.0.0.1"), SafeFetchError);
  const publicIp = await resolvePublicAddress("1.1.1.1");
  assert.deepEqual(publicIp, { address: "1.1.1.1", family: 4 });
});

test("localhost resolution is blocked", async () => {
  const records = await lookup("localhost", { all: true });
  assert.ok(records.length > 0);
  for (const record of records) assert.equal(isBlockedIp(record.address), true, record.address);
  await assert.rejects(resolvePublicAddress("localhost"), SafeFetchError);
});

test("image fetch limits match the SSRF policy", () => {
  assert.equal(IMAGE_FETCH_TIMEOUT_MS, 10_000);
  assert.equal(IMAGE_FETCH_MAX_BYTES, 15 * 1024 * 1024);
  assert.equal(IMAGE_FETCH_MAX_REDIRECTS, 3);
});
