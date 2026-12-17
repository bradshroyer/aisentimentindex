import { describe, expect, it, vi } from "vitest";
import { RateLimiter, bucketFor, clientIp, corsHeaders, inCidr, originRejected } from "@/lib/mcp/guard";
import { fixtureSource } from "./fixtures";

// The route itself, with the production data source swapped for fixtures
// (the real one wraps Supabase in Next's data cache).
vi.mock("@/lib/mcp/source", () => ({ productionSource: fixtureSource(), MCP_CACHE_TAG: "index-data" }));
const route = await import("@/app/mcp/route");

const URL = "https://sentimentindex.ai/mcp";

function req(method: string, headers: Record<string, string> = {}, body?: unknown) {
  return new Request(URL, {
    method,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const LIST = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

describe("origin check", () => {
  it("allows no Origin, Claude's origins and localhost; rejects others", () => {
    const at = (origin?: string) => req("POST", origin ? { origin } : {});
    expect(originRejected(at())).toBe(false);
    expect(originRejected(at("https://claude.ai"))).toBe(false);
    expect(originRejected(at("https://claude.com"))).toBe(false);
    expect(originRejected(at("http://localhost:6274"))).toBe(false);
    expect(originRejected(at("https://evil.example"))).toBe(true);
    expect(originRejected(at("null"))).toBe(true);
  });

  it("echoes only allowed origins in CORS headers", () => {
    expect(corsHeaders(req("POST", { origin: "https://claude.ai" }))["Access-Control-Allow-Origin"]).toBe("https://claude.ai");
    expect(corsHeaders(req("POST", { origin: "https://evil.example" }))).toEqual({});
    expect(corsHeaders(req("POST"))).toEqual({});
  });

  it("returns 403 from the route for a foreign origin", async () => {
    const res = await route.POST(req("POST", { origin: "https://evil.example" }, LIST));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toMatch(/Origin not allowed/);
  });

  it("answers a preflight from an allowed origin", async () => {
    const res = route.OPTIONS(req("OPTIONS", { origin: "http://localhost:6274" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toContain("mcp-protocol-version");
  });
});

describe("rate limit", () => {
  it("counts per window and reports when to retry", () => {
    const rl = new RateLimiter();
    const limits = [{ windowMs: 60_000, max: 3 }];
    const t0 = 1_000_000;
    expect(rl.check("a", limits, t0).ok).toBe(true);
    expect(rl.check("a", limits, t0 + 1).ok).toBe(true);
    expect(rl.check("a", limits, t0 + 2).ok).toBe(true);
    expect(rl.check("a", limits, t0 + 3)).toEqual({ ok: false, retryAfter: 60 });
    expect(rl.check("b", limits, t0 + 3).ok).toBe(true); // other clients unaffected
    expect(rl.check("a", limits, t0 + 60_000).ok).toBe(true); // window reset
  });

  it("a refused request doesn't use up the longer window", () => {
    const rl = new RateLimiter();
    const limits = [
      { windowMs: 1_000, max: 1 },
      { windowMs: 60_000, max: 2 },
    ];
    expect(rl.check("a", limits, 0).ok).toBe(true);
    expect(rl.check("a", limits, 10).ok).toBe(false);
    expect(rl.check("a", limits, 1_000).ok).toBe(true);
    expect(rl.check("a", limits, 2_000).ok).toBe(false); // minute window: 2 used
  });

  it("stays bounded in memory", () => {
    const rl = new RateLimiter(100);
    for (let i = 0; i < 1_000; i++) rl.check(`ip:${i}`, [{ windowMs: 60_000, max: 5 }], i);
    expect((rl as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(101);
  });

  it("puts Anthropic's shared ranges in one larger bucket", () => {
    expect(inCidr("160.79.104.10", "160.79.104.0/21")).toBe(true);
    expect(inCidr("160.79.111.255", "160.79.104.0/21")).toBe(true);
    expect(inCidr("160.79.112.0", "160.79.104.0/21")).toBe(false);
    expect(inCidr("153.61.223.1", "153.61.208.0/20")).toBe(true);
    expect(inCidr("2001:db8::1", "160.79.104.0/21")).toBe(false);
    expect(bucketFor("160.79.105.1").bucket).toBe("anthropic");
    expect(bucketFor("203.0.113.9").bucket).toBe("ip:203.0.113.9");
  });

  it("reads the client IP from the edge's forwarded-for header", () => {
    expect(clientIp(req("POST", { "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(clientIp(req("POST", { "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(req("POST"))).toBe("unknown");
  });

  it("returns 429 with Retry-After from the route after 60 calls a minute", async () => {
    const ip = { "x-forwarded-for": "198.51.100.77" };
    let last: Response | null = null;
    for (let i = 0; i < 61; i++) last = await route.POST(req("POST", { ...ip, "mcp-protocol-version": "2025-06-18" }, LIST));
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await last!.json()).error.message).toMatch(/Rate limit exceeded/);
  });
});

describe("route", () => {
  it("serves tools/list and marks responses uncacheable", async () => {
    const res = await route.POST(
      req("POST", { origin: "https://claude.ai", "x-forwarded-for": "198.51.100.1", "mcp-protocol-version": "2025-06-18" }, LIST)
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe("https://claude.ai");
    const body = await res.text();
    expect(body).toContain("get_latest");
  });
});
