import { McpServer, createMcpHandler, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ACTIVE_SOURCE_COUNT } from "../types";
import { SCORER_NAME, SITE_URL } from "../site";
import { LAST_BACKFILL_DAY } from "../stats";
import type { McpDataSource } from "./source";
import {
  ToolInputError,
  getDailySeries,
  getDailySeriesInput,
  getDailySeriesOutput,
  getDay,
  getDayInput,
  getDayOutput,
  getLatest,
  getLatestOutput,
  getMethodology,
  getMethodologyOutput,
  getOutletRankings,
  getOutletRankingsInput,
  getOutletRankingsOutput,
  searchHeadlinesInput,
  searchHeadlinesOutput,
  searchHeadlinesTool,
} from "./tools";

// The MCP server for the AI Sentiment Index: six read-only tools over the
// same data as the site. Served at /mcp (app/mcp/route.ts), documented at
// /mcp-docs. Stateless: createMcpHandler builds a fresh McpServer per request
// from `createServer`, so nothing is held between calls.

export const SERVER_NAME = "ai-sentiment-index";
export const SERVER_TITLE = "AI Sentiment Index";
export const SERVER_VERSION = "1.1.0";
export const SUPPORT_URL = "https://github.com/bradshroyer/aisentimentindex/issues";

export const INSTRUCTIONS = `The AI Sentiment Index (${SITE_URL}) measures how ${ACTIVE_SOURCE_COUNT} major news outlets cover AI. ${SCORER_NAME} scores each AI-related headline for its stance toward AI, from -1.0 (anti-AI) to +1.0 (pro-AI); a day's index value is the headline-weighted mean. Days are UTC. Every response carries as_of, the last complete day; the current day is partial and flagged in_progress. Headlines dated up to ${LAST_BACKFILL_DAY} came from a different collection method (a news-search backfill) than later ones (RSS), so comparisons across spring 2026 mix method with time; get_methodology explains this and the other caveats. Headline titles belong to their publishers and link to the original articles.`;

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const SERVICE_ERROR = `The index data could not be read just now (a database or network error on the server). Try again in a minute; if it keeps failing, report it at ${SUPPORT_URL}.`;

/** Run a tool body and shape the MCP result: JSON text plus structuredContent, or an actionable error. */
async function respond<T extends Record<string, unknown>>(
  body: () => Promise<T>,
  onError: (err: unknown) => void
): Promise<CallToolResult> {
  try {
    const out = await body();
    return { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out };
  } catch (err) {
    if (err instanceof ToolInputError) {
      return { content: [{ type: "text", text: err.message }], isError: true };
    }
    onError(err);
    return { content: [{ type: "text", text: SERVICE_ERROR }], isError: true };
  }
}

function logError(err: unknown) {
  console.error("[mcp] tool failed:", err instanceof Error ? err.message : err);
}

export function createServer(ds: McpDataSource, onError: (err: unknown) => void = logError): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION, websiteUrl: SITE_URL },
    { instructions: INSTRUCTIONS }
  );

  server.registerTool(
    "get_latest",
    {
      title: "Latest AI sentiment reading",
      description:
        "The current state of the AI Sentiment Index: the last complete day's mean sentiment toward AI across major news outlets (with its change from the previous day and positive/neutral/negative counts), the 7- and 30-day means, each outlet's mean that day, and today's partial reading if one exists. Use for questions like 'how is the media covering AI right now?'.",
      outputSchema: getLatestOutput,
      annotations: { title: "Latest AI sentiment reading", ...READ_ONLY },
    },
    async () => respond(() => getLatest(ds), onError)
  );

  server.registerTool(
    "get_daily_series",
    {
      title: "Daily AI sentiment series",
      description:
        "The index value for each day in a date range, oldest first, for all outlets combined or for one outlet, plus the range's overall mean. Defaults to the last 30 days. Returns up to 366 days per call; use next_cursor for longer ranges. Use for trends, charts and comparing periods.",
      inputSchema: getDailySeriesInput,
      outputSchema: getDailySeriesOutput,
      annotations: { title: "Daily AI sentiment series", ...READ_ONLY },
    },
    async (input) => respond(() => getDailySeries(ds, input), onError)
  );

  server.registerTool(
    "get_outlet_rankings",
    {
      title: "Outlet rankings",
      description:
        "Each news outlet's mean sentiment toward AI over the last 30 days, the last 365 days and all time, ranked from most positive to most critical, with headline counts. Use to compare outlets.",
      inputSchema: getOutletRankingsInput,
      outputSchema: getOutletRankingsOutput,
      annotations: { title: "Outlet rankings", ...READ_ONLY },
    },
    async (input) => respond(() => getOutletRankings(ds, input), onError)
  );

  server.registerTool(
    "get_day",
    {
      title: "One day's headlines and scores",
      description:
        "One UTC day in the index: its mean, counts and per-outlet means, and the day's headlines (title, outlet, score, the scoring model's one-line reason, and link). Headlines are paged (20 by default, up to 50) and can be filtered to one outlet or sorted by score. Use to explain why a day read the way it did.",
      inputSchema: getDayInput,
      outputSchema: getDayOutput,
      annotations: { title: "One day's headlines and scores", ...READ_ONLY },
    },
    async (input) => respond(() => getDay(ds, input), onError)
  );

  server.registerTool(
    "search_headlines",
    {
      title: "Search scored headlines",
      description:
        "Find scored headlines whose titles contain every word of a query (case-insensitive; titles only, not article text), optionally within dates and for one outlet. Returns newest first with each headline's score, the model's reason and link; 10 per page by default, at most 200 in all. Use to see how coverage of a company, product or topic was scored.",
      inputSchema: searchHeadlinesInput,
      outputSchema: searchHeadlinesOutput,
      annotations: { title: "Search scored headlines", ...READ_ONLY },
    },
    async (input) => respond(() => searchHeadlinesTool(ds, input), onError)
  );

  server.registerTool(
    "get_methodology",
    {
      title: "How the index works",
      description:
        "How the index is built: what the score measures, the scoring model, weighting, UTC days, the two collection eras (a 2025–April 2026 backfill and live RSS since March 2026) and known limitations, plus the list of outlets and how to cite it. Use before interpreting or comparing figures.",
      inputSchema: z.object({}),
      outputSchema: getMethodologyOutput,
      annotations: { title: "How the index works", ...READ_ONLY },
    },
    async () => respond(() => getMethodology(ds), onError)
  );

  return server;
}

/** Largest POST body the endpoint reads. Real tool calls are well under 2 KB. */
export const MAX_BODY_BYTES = 64 * 1024;

export function createHandler(ds: McpDataSource) {
  // Default responseMode ('auto'): one JSON body per call, since no tool
  // sends progress or other mid-call notifications.
  return createMcpHandler(() => createServer(ds), {
    maxRequestBodySize: MAX_BODY_BYTES,
    onerror: (err) => console.error("[mcp] request error:", err.message),
  });
}
