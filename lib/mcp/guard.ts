import { localhostAllowedOrigins, validateOriginHeader } from "@modelcontextprotocol/server";
import { SITE_HOST } from "../site";

// Request-level guards for the public /mcp endpoint: Origin validation (the
// MCP spec requires it, against DNS rebinding), CORS for browser-based
// clients such as MCP Inspector, and a per-IP rate limit.
//
// The rate limit is in memory, per server instance, so it is best effort: a
// burst spread across instances can pass it. It exists to stop one client
// from hammering a warm instance. The real cost protection is the data cache
// in lib/mcp/source.ts (repeat calls never reach Supabase), and a Vercel
// firewall rule on /mcp can add a global limit (see /mcp-docs and the PR).

// ── Origin ──

/**
 * Browser origins allowed to call the endpoint. Requests with no Origin
 * header (server-to-server: claude.ai's connector backend, Claude Code, curl)
 * always pass, as the SDK's validator does.
 */
export const ALLOWED_ORIGIN_HOSTS = [
  "claude.ai",
  "claude.com",
  "www.claude.com",
  SITE_HOST,
  ...localhostAllowedOrigins(),
];

/** The Origin to echo in CORS headers, or null when there is none or it isn't allowed. */
export function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  return validateOriginHeader(origin, ALLOWED_ORIGIN_HOSTS).ok ? origin : null;
}

export function originRejected(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && !validateOriginHeader(origin, ALLOWED_ORIGIN_HOSTS).ok;
}

// ── CORS ──

const ALLOW_HEADERS = [
  "content-type",
  "accept",
  "mcp-protocol-version",
  "mcp-method",
  "mcp-name",
  "mcp-session-id",
  "last-event-id",
].join(", ");

export function corsHeaders(request: Request): Record<string, string> {
  const origin = allowedOrigin(request);
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": ALLOW_HEADERS,
    "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version, retry-after",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

// ── Rate limit ──

export interface Limit {
  windowMs: number;
  max: number;
}

/** Per client IP. A conversation in Claude makes a handful of requests per tool call at most. */
export const PER_IP_LIMITS: Limit[] = [
  { windowMs: 60_000, max: 60 },
  { windowMs: 3_600_000, max: 600 },
];

/**
 * Requests that claude.ai and Claude Desktop send come from Anthropic's
 * shared outbound ranges, so every Claude user arrives from the same few
 * addresses. Those share one larger bucket instead of a per-IP one.
 * https://platform.claude.com/docs/en/api/ip-addresses
 */
export const ANTHROPIC_RANGES = ["160.79.104.0/21", "153.61.208.0/20"];
export const ANTHROPIC_LIMITS: Limit[] = [
  { windowMs: 60_000, max: 1_200 },
  { windowMs: 3_600_000, max: 30_000 },
];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

export function inCidr(ip: string, cidr: string): boolean {
  const [base, bitsStr] = cidr.split("/");
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(base);
  const bits = Number(bitsStr);
  if (a === null || b === null) return false;
  const size = 2 ** (32 - bits);
  return Math.floor(a / size) === Math.floor(b / size);
}

/**
 * The caller's IP. On Vercel, `x-forwarded-for` is set by the edge (a value
 * the client sent is overwritten), so its first entry is the client.
 */
export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  const first = fwd?.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "unknown";
}

export interface RateDecision {
  ok: boolean;
  /** Seconds until the window that refused the request resets. */
  retryAfter: number;
}

/** Fixed-window counters keyed by bucket and window. Nothing is persisted. */
export class RateLimiter {
  private hits = new Map<string, { start: number; count: number }>();

  constructor(private readonly maxKeys = 20_000) {}

  check(bucket: string, limits: Limit[], now = Date.now()): RateDecision {
    if (this.hits.size > this.maxKeys) this.prune(now);
    let refused: RateDecision | null = null;
    const counters = limits.map((l) => {
      const key = `${bucket}|${l.windowMs}`;
      let c = this.hits.get(key);
      if (!c || now - c.start >= l.windowMs) {
        c = { start: now, count: 0 };
        this.hits.set(key, c);
      }
      if (c.count >= l.max && !refused) {
        refused = { ok: false, retryAfter: Math.ceil((c.start + l.windowMs - now) / 1000) };
      }
      return c;
    });
    if (refused) return refused;
    for (const c of counters) c.count++;
    return { ok: true, retryAfter: 0 };
  }

  private prune(now: number) {
    // Drop every counter older than the longest window; then, if still too
    // many, the oldest half. Either way memory stays bounded.
    const longest = Math.max(...PER_IP_LIMITS.map((l) => l.windowMs));
    for (const [k, c] of this.hits) if (now - c.start >= longest) this.hits.delete(k);
    if (this.hits.size > this.maxKeys) {
      const keys = [...this.hits.keys()];
      for (const k of keys.slice(0, Math.floor(keys.length / 2))) this.hits.delete(k);
    }
  }
}

/** Which bucket and limits a request counts against. The IP is used only here, in memory. */
export function bucketFor(ip: string): { bucket: string; limits: Limit[] } {
  if (ANTHROPIC_RANGES.some((c) => inCidr(ip, c))) return { bucket: "anthropic", limits: ANTHROPIC_LIMITS };
  return { bucket: `ip:${ip}`, limits: PER_IP_LIMITS };
}

export function jsonRpcError(status: number, code: number, message: string, headers: Record<string, string> = {}): Response {
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, headers }
  );
}
