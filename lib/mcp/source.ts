import { unstable_cache } from "next/cache";
import { fetchDailyScores, fetchDayHeadlines, searchHeadlines, type HeadlineSearch, type HeadlineSearchResult } from "../data";
import { API_REVALIDATE_SECONDS, utcToday } from "../api";
import type { DailyScore, Headline } from "../types";

// Where the MCP tools get their data. The tools (lib/mcp/tools.ts) only see
// this interface, so tests hand them fixtures and never touch Supabase.
//
// Cost model. The JSON API is static (lib/api.ts): the CDN answers and the
// database sees one query per route per 6h. An MCP call is a POST with
// arguments, so it can't be static; instead every read below goes through
// Next's data cache on the same 6h cadence, keyed by its arguments. However
// many clients call, Supabase sees one `daily_scores` read per 6h, one read
// per distinct day asked for, and one per distinct search. The ingest's
// revalidate call (app/api/revalidate) clears the tag after new data lands.

export interface McpDataSource {
  /** All of `daily_scores`, oldest first (as `fetchDailyScores`). */
  dailyScores(): Promise<DailyScore[]>;
  /** One day's headlines with `rationale`, newest first. */
  dayHeadlines(date: string): Promise<Headline[]>;
  /** A title search: up to `limit + 1` rows, and how many match in all. */
  search(s: HeadlineSearch): Promise<HeadlineSearchResult>;
  /** Today's UTC date, YYYY-MM-DD (injectable for tests). */
  today(): string;
}

/** Cache tag for every MCP read; cleared by /api/revalidate after an ingest. */
export const MCP_CACHE_TAG = "index-data";

const OPTIONS = { revalidate: API_REVALIDATE_SECONDS, tags: [MCP_CACHE_TAG] };

const cachedDailyScores = unstable_cache(fetchDailyScores, ["mcp", "daily_scores"], OPTIONS);
const cachedDayHeadlines = unstable_cache(fetchDayHeadlines, ["mcp", "day_headlines"], OPTIONS);
// "v2": the result became { rows, total }. Vercel's data cache outlives a deploy,
// so a new key keeps old array-shaped entries from being read back.
const cachedSearch = unstable_cache(searchHeadlines, ["mcp", "search_headlines", "v2"], OPTIONS);

export const productionSource: McpDataSource = {
  dailyScores: () => cachedDailyScores(),
  dayHeadlines: (date) => cachedDayHeadlines(date),
  search: (s) => cachedSearch(s),
  today: () => utcToday(),
};
