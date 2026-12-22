import { getSupabase } from "./supabase";
import type { Headline, DailyScore, SourceStats } from "./types";
import { SOURCES } from "./types";
import { decodeEntities } from "./text";
import { HEADLINE_COLUMNS, normalizeHeadline } from "./clientData";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { API_REVALIDATE_SECONDS } from "./api";
import { ARCHIVE_REVALIDATE_SECONDS } from "./refresh";
import fs from "fs";
import path from "path";

/**
 * Fetch daily scores — from Supabase if configured, otherwise from local data.json.
 */
export async function fetchDailyScores(): Promise<DailyScore[]> {
  const supabase = getSupabase();

  if (supabase) {
    // PostgREST caps a response at 1000 rows, and this table gains one row a
    // day (it passes 1000 around Sep 2027), so page through it the same way
    // fetchHeadlinesBetween does. `date` is the primary key, so ordering by it
    // keeps the pages stable.
    const rows = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("daily_scores")
        .select("*")
        .order("date", { ascending: true })
        .range(offset, offset + pageSize - 1);

      if (error) throw error;
      if (!data || data.length === 0) break;
      rows.push(...data);
      if (data.length < pageSize) break;
    }

    return rows.map((row) =>
      withoutRetired({
        date: row.date,
        mean: row.mean,
        count: row.count,
        pos: row.pos,
        neg: row.neg,
        neu: row.neu,
        sources: (row.sources as string[]) ?? [],
        by_source: (row.by_source as Record<string, SourceStats>) ?? {},
      })
    );
  }

  // Fallback: read from local data.json
  return loadDailyScoresFromFile();
}

/**
 * `fetchDailyScores` deduped per request: pages that need the series in both
 * `generateMetadata` and the page body share one query.
 */
export const getDailyScores = cache(fetchDailyScores);

// The day and month pages read the series through a shared copy, so rebuilding
// many of them costs one `daily_scores` read instead of one each. Two copies,
// because Next caps a page's lifetime at that of the shortest-lived cache it
// reads: settled pages use the 7-day copy and stay cached for 7 days, recent
// ones use the 6-hour copy and expire in 6 hours.
//
// No `tags` on purpose: a page inherits the tags of the caches it reads, so
// clearing a shared tag after an ingest would expire the whole archive again.
// Refreshing a page by path (/api/revalidate) already makes Next skip any copy
// older than that refresh, for that page. Keyed by deployment because Vercel's
// data cache outlives a deploy, unlike the pages themselves.
const DEPLOYMENT = process.env.VERCEL_DEPLOYMENT_ID ?? "local";
const recentScores = unstable_cache(fetchDailyScores, ["daily_scores", "recent", DEPLOYMENT], {
  revalidate: API_REVALIDATE_SECONDS,
});
const archiveScores = unstable_cache(fetchDailyScores, ["daily_scores", "archive", DEPLOYMENT], {
  revalidate: ARCHIVE_REVALIDATE_SECONDS,
});

/** The series for a day or month page; `recent` from lib/refresh.ts. */
export const getSharedDailyScores = cache((recent: boolean) => (recent ? recentScores() : archiveScores()));

/**
 * Dates of the headlines stored since `since` (ISO timestamp), for
 * /api/revalidate. `timestamp` is the ingest time on RSS rows.
 */
export async function fetchDatesTouchedSince(since: string): Promise<string[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("headlines")
    .select("date")
    .gte("timestamp", since)
    .order("id", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return [...new Set((data ?? []).map((r) => r.date as string))];
}

// Belt and braces for retired sources: the Python aggregation already leaves
// them out of daily_scores, but a row written before a source was retired
// would otherwise still list it per-source (leaderboard, day detail).
function withoutRetired(d: DailyScore): DailyScore {
  const active = new Set(SOURCES);
  return {
    ...d,
    sources: d.sources.filter((s) => active.has(s)),
    by_source: Object.fromEntries(
      Object.entries(d.by_source).filter(([s]) => active.has(s))
    ),
  };
}

// The server renders only the default 30-day view; older slices stream in on
// demand from the browser (lib/clientData.ts fetchHeadlinesRange). The 5-day
// pad means a slightly stale ingest still doesn't force a fetch on first
// paint. The chart is driven by `daily_scores` (which stays all-time), so
// every range renders instantly — only headline-backed views (table, day
// detail) wait on the on-demand fetch.
const INITIAL_HEADLINES_DAYS = 35;

/** Start of the server-rendered headlines window (YYYY-MM-DD). */
export function headlinesSince(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - INITIAL_HEADLINES_DAYS);
  return d.toISOString().slice(0, 10);
}

/**
 * Fetch headlines from `since` onward — from Supabase if configured,
 * otherwise from local data.json.
 */
export async function fetchHeadlines(since: string): Promise<Headline[]> {
  return fetchHeadlinesBetween(since, null);
}

/**
 * Fetch headlines with date in [since, until] (inclusive; `until = null`
 * means open-ended), newest first. Backs the per-day and per-month pages,
 * which need one bounded slice rather than everything since a cutoff.
 * `columns` defaults to the shared homepage list; pass a wider one only for a
 * page that renders the extra fields.
 */
export async function fetchHeadlinesBetween(
  since: string,
  until: string | null,
  columns: string = HEADLINE_COLUMNS
): Promise<Headline[]> {
  const supabase = getSupabase();

  if (supabase) {
    const allData: Headline[] = [];
    let offset = 0;
    const pageSize = 1000;

    while (true) {
      let query = supabase
        .from("headlines")
        .select(columns)
        .gte("date", since);
      if (until) query = query.lte("date", until);

      const { data, error } = await query
        .in("source", SOURCES as string[])
        .not("about_ai", "is", false)
        // id tiebreaker keeps offset pagination stable across requests —
        // timestamps tie within an ingest batch (see lib/clientData.ts).
        .order("timestamp", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + pageSize - 1);

      if (error) throw error;
      if (!data || data.length === 0) break;

      allData.push(...(data as unknown as Headline[]).map(normalizeHeadline));
      if (data.length < pageSize) break;
      offset += pageSize;
    }

    return allData;
  }

  // Fallback: read from local data.json. An open-ended fetch ships the whole
  // file — dev without Supabase has no on-demand source for older slices.
  const all = loadHeadlinesFromFile();
  if (!until) return all;
  return all.filter((h) => h.date >= since && h.date <= until);
}

// The per-day page is the one place the scorer's one-line reason is shown, so
// it is the one fetch that asks for it. Deliberately NOT part of
// HEADLINE_COLUMNS: that list also feeds the homepage payload (35 days of
// headlines) and the browser's on-demand slices, which never render it.
const DAY_HEADLINE_COLUMNS = `${HEADLINE_COLUMNS},rationale`;

/** Postgres `undefined_column`, passed through by PostgREST as the error code. */
const UNDEFINED_COLUMN = "42703";

/**
 * One day's headlines, with `rationale`. If the column isn't there (migration
 * 008 not applied to this database yet) the page still renders, just without
 * reasons — a missing optional column must not 500 every day page.
 */
export async function fetchDayHeadlines(date: string): Promise<Headline[]> {
  try {
    return await fetchHeadlinesBetween(date, date, DAY_HEADLINE_COLUMNS);
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== UNDEFINED_COLUMN) throw err;
    return fetchHeadlinesBetween(date, date);
  }
}

// The monthly pages break the month down by the model's topic and company
// tags, so their fetch adds those two columns. Like `rationale`, they stay out
// of HEADLINE_COLUMNS, which feeds the homepage payload.
const MONTH_HEADLINE_COLUMNS = `${HEADLINE_COLUMNS},topics,companies`;

/**
 * One month's headlines, with `topics` and `companies`. Falls back to the
 * plain columns if migration 009 isn't applied to this database, in which
 * case every row reads as untagged and the topics section stays hidden.
 */
export async function fetchMonthHeadlines(since: string, until: string): Promise<Headline[]> {
  try {
    return await fetchHeadlinesBetween(since, until, MONTH_HEADLINE_COLUMNS);
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== UNDEFINED_COLUMN) throw err;
    return fetchHeadlinesBetween(since, until);
  }
}

/**
 * The `n` highest- and lowest-scored headlines dated in [since, until], with
 * `rationale`, for pages that quote a long period's strongest readings (the
 * year page). Two ordered, limited queries rather than paging through every
 * headline in the range. Ties go to the most recent.
 */
export async function fetchExtremeHeadlines(
  since: string,
  until: string,
  n: number
): Promise<{ positive: Headline[]; negative: Headline[] }> {
  const supabase = getSupabase();
  if (!supabase) {
    const all = loadHeadlinesFromFile().filter((h) => h.date >= since && h.date <= until);
    const byScore = [...all].sort((a, b) => b.score - a.score);
    return { positive: byScore.slice(0, n), negative: byScore.slice(-n).reverse() };
  }

  const query = async (ascending: boolean, columns: string) => {
    const { data, error } = await supabase
      .from("headlines")
      .select(columns)
      .gte("date", since)
      .lte("date", until)
      .in("source", SOURCES as string[])
      .not("about_ai", "is", false)
      .order("score", { ascending })
      .order("timestamp", { ascending: false })
      .order("id", { ascending: false })
      .limit(n);
    if (error) throw error;
    return ((data ?? []) as unknown as Headline[]).map(normalizeHeadline);
  };

  const both = (columns: string) => Promise.all([query(false, columns), query(true, columns)]);
  try {
    const [positive, negative] = await both(DAY_HEADLINE_COLUMNS);
    return { positive, negative };
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== UNDEFINED_COLUMN) throw err;
    const [positive, negative] = await both(HEADLINE_COLUMNS);
    return { positive, negative };
  }
}

export interface HeadlineSearchResult {
  rows: Headline[];
  total: number;
}

export interface HeadlineSearch {
  /** Words that must all appear in the title (case-insensitive substrings). */
  terms: string[];
  since: string;
  until: string;
  /** One outlet, or null for every active outlet. */
  source: string | null;
  offset: number;
  limit: number;
}

/**
 * Headlines whose title contains every term, dated in [since, until], newest
 * first, with `rationale`. Backs the MCP `search_headlines` tool (lib/mcp/).
 * Same row filters as `fetchHeadlinesBetween` (active outlets, about AI).
 * Terms must already be stripped of LIKE wildcards (`%`, `_`, `*`, `\`).
 * Returns up to `limit + 1` rows so the caller can tell whether more exist,
 * and `total`, the number of headlines matching in all (one exact count on the
 * same query, so still one round trip).
 */
export async function searchHeadlines(s: HeadlineSearch): Promise<HeadlineSearchResult> {
  const supabase = getSupabase();
  if (!supabase) {
    const lower = s.terms.map((t) => t.toLowerCase());
    const matches = loadHeadlinesFromFile().filter(
      (h) =>
        h.date >= s.since &&
        h.date <= s.until &&
        (s.source === null || h.source === s.source) &&
        lower.every((t) => h.title.toLowerCase().includes(t))
    );
    return { rows: matches.slice(s.offset, s.offset + s.limit + 1), total: matches.length };
  }

  const run = async (columns: string) => {
    let query = supabase
      .from("headlines")
      .select(columns, { count: "exact" })
      .gte("date", s.since)
      .lte("date", s.until);
    // Repeated filters on one column are ANDed by PostgREST.
    for (const term of s.terms) query = query.ilike("title", `%${term}%`);
    query = s.source
      ? query.eq("source", s.source)
      : query.in("source", SOURCES as string[]);
    const { data, error, count } = await query
      .not("about_ai", "is", false)
      .order("timestamp", { ascending: false })
      .order("id", { ascending: false })
      .range(s.offset, s.offset + s.limit);
    if (error) throw error;
    const rows = ((data ?? []) as unknown as Headline[]).map(normalizeHeadline);
    return { rows, total: count ?? s.offset + rows.length };
  };

  try {
    return await run(DAY_HEADLINE_COLUMNS);
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== UNDEFINED_COLUMN) throw err;
    return run(HEADLINE_COLUMNS);
  }
}

// --- Local file fallback for dev without Supabase ---

type DailyScoreRaw = {
  mean: number;
  count: number;
  pos: number;
  neg: number;
  neu: number;
  sources?: string[];
  by_source?: Record<string, SourceStats>;
};

type HeadlineRaw = {
  title?: string;
  summary?: string | null;
  url?: string | null;
  source: string;
  date: string;
  timestamp?: string;
  score_raw?: number;
  score: number;
  scored_by?: string | null;
  rationale?: string | null;
};

type DataJson = {
  daily_scores?: Record<string, DailyScoreRaw>;
  headlines?: HeadlineRaw[];
};

function loadDataJson(): DataJson | null {
  try {
    const filePath = path.join(process.cwd(), "data.json");
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as DataJson;
  } catch {
    return null;
  }
}

function loadDailyScoresFromFile(): DailyScore[] {
  const data = loadDataJson();
  if (!data?.daily_scores) return [];

  return Object.entries(data.daily_scores)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({
      date,
      mean: d.mean,
      count: d.count,
      pos: d.pos,
      neg: d.neg,
      neu: d.neu,
      sources: d.sources ?? [],
      by_source: d.by_source ?? {},
    }));
}

function loadHeadlinesFromFile(): Headline[] {
  const data = loadDataJson();
  if (!data?.headlines) return [];

  return data.headlines
    .map((h: HeadlineRaw, i: number) => ({
      id: i,
      title: decodeEntities(h.title ?? ""),
      summary: h.summary == null ? null : decodeEntities(h.summary),
      url: h.url ?? null,
      source: h.source,
      date: h.date,
      timestamp: h.timestamp ?? "",
      score_raw: h.score_raw ?? h.score,
      score: h.score,
      scored_by: h.scored_by ?? null,
      // Only when present, so the dev homepage payload doesn't grow a null per row.
      ...(h.rationale ? { rationale: h.rationale } : {}),
    }))
    .sort((a: Headline, b: Headline) => b.timestamp.localeCompare(a.timestamp));
}
