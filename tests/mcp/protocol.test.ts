import { describe, expect, it, vi } from "vitest";
import { createHandler } from "@/lib/mcp/server";
import { LAST_COMPLETE, fixtureSource } from "./fixtures";

// End to end: real JSON-RPC over the Web-standard handler the route mounts,
// for both protocol eras the SDK serves (2025-era with `initialize`, and
// 2026-07-28 with per-request `_meta`).

const URL = "https://sentimentindex.ai/mcp";
const MODERN = "2026-07-28";
const LEGACY = "2025-06-18";

let nextId = 1;

async function post(handler: ReturnType<typeof createHandler>, body: unknown, headers: Record<string, string> = {}) {
  const res = await handler.fetch(
    new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    })
  );
  const text = await res.text();
  // A legacy response may arrive as a single SSE event.
  const json = text.startsWith("event:") || text.startsWith("data:")
    ? JSON.parse(text.split("\n").find((l) => l.startsWith("data:"))!.slice(5))
    : text ? JSON.parse(text) : null;
  return { status: res.status, json };
}

function legacy(method: string, params: Record<string, unknown> = {}) {
  return { jsonrpc: "2.0", id: nextId++, method, params };
}

function modern(method: string, params: Record<string, unknown> = {}) {
  return {
    jsonrpc: "2.0",
    id: nextId++,
    method,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": MODERN,
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
      },
    },
  };
}

function modernHeaders(method: string, name?: string): Record<string, string> {
  return { "mcp-protocol-version": MODERN, "mcp-method": method, ...(name ? { "mcp-name": name } : {}) };
}

const TOOL_NAMES = [
  "get_latest",
  "get_daily_series",
  "get_outlet_rankings",
  "get_day",
  "search_headlines",
  "get_methodology",
];

describe("2025-era clients (initialize handshake, stateless)", () => {
  const handler = createHandler(fixtureSource());

  it("initializes and advertises tools and instructions", async () => {
    const { status, json } = await post(
      handler,
      legacy("initialize", { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: "test", version: "1" } })
    );
    expect(status).toBe(200);
    expect(json.result.protocolVersion).toBe(LEGACY);
    expect(json.result.serverInfo.name).toBe("ai-sentiment-index");
    expect(json.result.capabilities.tools).toBeDefined();
    expect(json.result.instructions).toContain("as_of");
  });

  it("lists six read-only tools with titles and annotations", async () => {
    const { json } = await post(handler, legacy("tools/list"), { "mcp-protocol-version": LEGACY });
    const tools = json.result.tools;
    expect(tools.map((t: { name: string }) => t.name)).toEqual(TOOL_NAMES);
    for (const t of tools) {
      expect(t.name.length).toBeLessThanOrEqual(64);
      expect(t.title).toBeTruthy();
      expect(t.description.length).toBeGreaterThan(50);
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, title: t.title });
      expect(t.inputSchema.type).toBe("object");
      expect(t.outputSchema.type).toBe("object");
    }
  });

  it("calls a tool and returns text plus structuredContent", async () => {
    const { json } = await post(handler, legacy("tools/call", { name: "get_latest", arguments: {} }), {
      "mcp-protocol-version": LEGACY,
    });
    expect(json.result.isError).toBeFalsy();
    expect(json.result.structuredContent.as_of).toBe(LAST_COMPLETE);
    expect(JSON.parse(json.result.content[0].text)).toEqual(json.result.structuredContent);
  });

  it("turns invalid arguments into a tool error, not a crash", async () => {
    const { json } = await post(
      handler,
      legacy("tools/call", { name: "get_day", arguments: { date: "2026-02-30" } }),
      { "mcp-protocol-version": LEGACY }
    );
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toMatch(/calendar date|date/i);
  });

  it("explains a missing day in the tool result", async () => {
    const { json } = await post(
      handler,
      legacy("tools/call", { name: "get_day", arguments: { date: "2024-01-01" } }),
      { "mcp-protocol-version": LEGACY }
    );
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toMatch(/No index reading for 2024-01-01/);
  });
});

describe("2026-07-28 clients (stateless, per-request _meta)", () => {
  const handler = createHandler(fixtureSource());

  it("lists the tools", async () => {
    const { status, json } = await post(handler, modern("tools/list"), modernHeaders("tools/list"));
    expect(status).toBe(200);
    expect(json.result.tools.map((t: { name: string }) => t.name)).toEqual(TOOL_NAMES);
  });

  it("calls every tool successfully", async () => {
    const args: Record<string, Record<string, unknown>> = {
      get_latest: {},
      get_daily_series: { start: "2026-12-01", end: "2026-12-10" },
      get_outlet_rankings: { window: "last_30_days" },
      get_day: { date: LAST_COMPLETE, limit: 5 },
      search_headlines: { query: "OpenAI", limit: 5 },
      get_methodology: {},
    };
    for (const name of TOOL_NAMES) {
      const { status, json } = await post(
        handler,
        modern("tools/call", { name, arguments: args[name] }),
        modernHeaders("tools/call", name)
      );
      expect(status, name).toBe(200);
      expect(json.result.isError, `${name}: ${json.result.content?.[0]?.text}`).toBeFalsy();
      expect(json.result.structuredContent.as_of, name).toBe(LAST_COMPLETE);
      expect(json.result.structuredContent.attribution, name).toContain("AI Sentiment Index");
      // Keep responses small: well under the clients' limits.
      expect(json.result.content[0].text.length, name).toBeLessThan(30_000);
    }
  });

  it("reports a database failure as an actionable tool error", async () => {
    const onError = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = createHandler(
      fixtureSource({ dailyScores: async () => Promise.reject(new Error("connection refused")) })
    );
    const { json } = await post(
      failing,
      modern("tools/call", { name: "get_latest", arguments: {} }),
      modernHeaders("tools/call", "get_latest")
    );
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toMatch(/could not be read just now/);
    expect(json.result.content[0].text).not.toContain("connection refused");
    onError.mockRestore();
  });
});

describe("HTTP surface", () => {
  const handler = createHandler(fixtureSource());

  it("answers GET and DELETE with 405 (no sessions)", async () => {
    for (const method of ["GET", "DELETE"]) {
      const res = await handler.fetch(new Request(URL, { method, headers: { accept: "text/event-stream" } }));
      expect(res.status).toBe(405);
    }
  });

  it("refuses oversized bodies", async () => {
    const res = await handler.fetch(
      new Request(URL, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify(legacy("tools/list", { pad: "x".repeat(100_000) })),
      })
    );
    expect(res.status).toBe(413);
  });
});
