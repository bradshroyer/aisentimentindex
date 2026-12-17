import { createHandler } from "@/lib/mcp/server";
import { productionSource } from "@/lib/mcp/source";
import {
  RateLimiter,
  bucketFor,
  clientIp,
  corsHeaders,
  jsonRpcError,
  originRejected,
} from "@/lib/mcp/guard";

// The MCP endpoint (Streamable HTTP, stateless, read-only, no auth).
// Documented at /mcp-docs; the tools live in lib/mcp/.
//
// Unlike /api/v1/*, this route reads the request (every call is a POST with
// arguments), so it is dynamic. The database stays behind the data cache in
// lib/mcp/source.ts: repeat calls are answered from cache, never Supabase.
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const handler = createHandler(productionSource);
const limiter = new RateLimiter();

function withHeaders(res: Response, extra: Record<string, string>): Response {
  if (Object.keys(extra).length === 0) return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function serve(request: Request): Promise<Response> {
  const cors = corsHeaders(request);
  if (originRejected(request)) {
    return jsonRpcError(403, -32600, "Origin not allowed. Browser clients must be served from claude.ai, claude.com or localhost.");
  }

  if (request.method === "POST") {
    const { bucket, limits } = bucketFor(clientIp(request));
    const decision = limiter.check(bucket, limits);
    if (!decision.ok) {
      return jsonRpcError(
        429,
        -32000,
        `Rate limit exceeded for the AI Sentiment Index MCP server. Try again in ${decision.retryAfter} seconds.`,
        { ...cors, "Retry-After": String(decision.retryAfter) }
      );
    }
  }

  const res = await handler.fetch(request);
  return withHeaders(res, { ...cors, "Cache-Control": "no-store" });
}

export const POST = serve;
export const GET = serve;
export const DELETE = serve;

export function OPTIONS(request: Request): Response {
  if (originRejected(request)) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}
