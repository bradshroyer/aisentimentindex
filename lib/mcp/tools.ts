import { z } from "zod";
import { lastCompleteDay, round } from "../api";
import { addDays } from "../bucketing";
import { isValidDate, NEUTRAL_BAND } from "../format";
import { MIN_HEADLINES_TO_NAME } from "../leaderboard";
import { aggregate } from "../recaps";
import { SCORER_MODEL_ID, SCORER_NAME, SITE_URL } from "../site";
import { LAST_BACKFILL_DAY, RSS_INGEST_START, outletRanking, periodStats } from "../stats";
import { SOURCES, type DailyScore, type Headline } from "../types";
import type { McpDataSource } from "./source";

// The six MCP tools as plain async functions over an McpDataSource, plus the
// zod schemas that describe their inputs and outputs. lib/mcp/server.ts
// registers them; tests call them directly with fixture data.
//
// Rules every tool follows:
// - `as_of` is the last complete UTC day. Summary numbers never include the
//   in-progress day (CLAUDE.md); a series row or day for today is flagged.
// - Means are headline-weighted unless a field says otherwise.
// - Headlines come back as title, outlet, date, score, reason and URL. Never
//   the RSS summary: it is the publisher's text, and the site doesn't show it.
// - Anything that can grow is paginated with an opaque `cursor`.

export const ATTRIBUTION =
  "AI Sentiment Index (https://sentimentindex.ai), by Veteran Design. Scores and aggregates: MIT license.";
export const HEADLINE_ATTRIBUTION = `${ATTRIBUTION} Headline titles belong to their publishers; each links to the original article.`;
export const SCALE = `-1.0 (anti-AI) to +1.0 (pro-AI); a single headline scoring within ±${NEUTRAL_BAND} counts as neutral; the band sorts headlines, not means`;

const DIGITS = 3;
const r = (n: number) => round(n, DIGITS);

/** Max days one get_daily_series page returns. */
export const SERIES_PAGE_DAYS = 366;
export const DAY_PAGE_DEFAULT = 20;
export const DAY_PAGE_MAX = 50;
export const SEARCH_PAGE_DEFAULT = 10;
export const SEARCH_PAGE_MAX = 25;
/** search_headlines stops paging after this many results; narrow the query instead. */
export const SEARCH_MAX_RESULTS = 200;
const SEARCH_MAX_TERMS = 6;

/** A problem with the caller's input or the data it asked for: shown to the model as-is. */
export class ToolInputError extends Error {}

// ── Input pieces ──

const outletEnum = z.enum(SOURCES as [string, ...string[]]);

const dateField = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .refine(isValidDate, "Not a real calendar date")
    .describe(`${what} (YYYY-MM-DD, UTC)`);

const cursorField = z
  .string()
  .max(200)
  .describe("Opaque cursor from a previous response's next_cursor; repeat the other arguments unchanged.");

// ── Cursors ──
// base64url JSON naming the tool, so a cursor can't be replayed on another.

function encodeCursor(tool: string, value: string | number): string {
  return Buffer.from(JSON.stringify({ t: tool, v: value })).toString("base64url");
}

function decodeCursor<T extends string | number>(tool: string, cursor: string, kind: "string" | "number"): T {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (parsed?.t === tool && typeof parsed.v === kind) return parsed.v as T;
  } catch {
    // fall through
  }
  throw new ToolInputError("Invalid cursor. Repeat the call without `cursor` to start from the first page.");
}

// ── Shared output pieces ──

const outletMean = z.object({ outlet: z.string(), mean: z.number(), headlines: z.number() });

const headlineOut = z.object({
  date: z.string(),
  title: z.string(),
  outlet: z.string(),
  score: z.number(),
  reason: z.string().nullable().describe("The scoring model's one-line reason for the score (its own words, not the outlet's)."),
  url: z.string().nullable(),
});

function toHeadline(h: Headline): z.infer<typeof headlineOut> {
  return {
    date: h.date,
    title: h.title,
    outlet: h.source,
    score: r(h.score),
    reason: h.rationale ?? null,
    url: h.url,
  };
}

function byOutlet(day: DailyScore): z.infer<typeof outletMean>[] {
  return Object.entries(day.by_source)
    .filter(([, s]) => s && s.count > 0)
    .map(([outlet, s]) => ({ outlet, mean: r(s.mean), headlines: s.count }))
    .sort((a, b) => b.mean - a.mean);
}

interface Loaded {
  rows: DailyScore[];
  today: string;
  /** Last complete day. */
  last: DailyScore;
  first: string;
  newest: string;
}

async function load(ds: McpDataSource): Promise<Loaded> {
  const rows = await ds.dailyScores();
  const today = ds.today();
  const last = lastCompleteDay(rows, today);
  if (!last) throw new ToolInputError("The index has no complete day of data yet.");
  return { rows, today, last, first: rows[0].date, newest: rows[rows.length - 1].date };
}

function windowMean(rows: DailyScore[], from: string, to: string) {
  const s = periodStats(rows, { from, to });
  return {
    from,
    to,
    mean: s.headlineWeighted === null ? null : r(s.headlineWeighted),
    headlines: s.count,
    days_with_data: s.days,
  };
}

const windowOut = z.object({
  from: z.string(),
  to: z.string(),
  mean: z.number().nullable(),
  headlines: z.number(),
  days_with_data: z.number(),
});

const meta = {
  as_of: z.string().describe("The last complete UTC day in the data. Summary figures run through this day."),
  attribution: z.string(),
};

// ── get_latest ──

export const getLatestOutput = z.object({
  ...meta,
  scale: z.string(),
  weighting: z.string(),
  last_complete_day: z.object({
    date: z.string(),
    mean: z.number(),
    headlines: z.number(),
    positive: z.number(),
    neutral: z.number(),
    negative: z.number(),
    previous_day: z.string().nullable(),
    change_from_previous_day: z.number().nullable(),
    url: z.string(),
  }),
  last_7_days: windowOut,
  last_30_days: windowOut,
  by_outlet: z.array(outletMean).describe("The last complete day, per outlet, most positive first."),
  today_in_progress: z
    .object({ date: z.string(), mean: z.number(), headlines: z.number(), note: z.string() })
    .nullable(),
});

export async function getLatest(ds: McpDataSource): Promise<z.infer<typeof getLatestOutput>> {
  const { rows, today, last } = await load(ds);
  const i = rows.indexOf(last);
  const prev = i > 0 ? rows[i - 1] : null;
  const newest = rows[rows.length - 1];
  const inProgress = newest.date >= today ? newest : null;

  return {
    as_of: last.date,
    attribution: ATTRIBUTION,
    scale: SCALE,
    weighting: "Headline-weighted: each headline counts once, so outlets that publish more move the mean more.",
    last_complete_day: {
      date: last.date,
      mean: r(last.mean),
      headlines: last.count,
      positive: last.pos,
      neutral: last.neu,
      negative: last.neg,
      previous_day: prev?.date ?? null,
      change_from_previous_day: prev ? r(last.mean - prev.mean) : null,
      url: `${SITE_URL}/day/${last.date}`,
    },
    last_7_days: windowMean(rows, addDays(last.date, -6), last.date),
    last_30_days: windowMean(rows, addDays(last.date, -29), last.date),
    by_outlet: byOutlet(last),
    today_in_progress: inProgress
      ? {
          date: inProgress.date,
          mean: r(inProgress.mean),
          headlines: inProgress.count,
          note: "Partial: this UTC day is still being collected, so its mean will change.",
        }
      : null,
  };
}

// ── get_daily_series ──

export const getDailySeriesInput = z.object({
  start: dateField("First day").optional().describe("First day (YYYY-MM-DD, UTC). Default: 29 days before `end`."),
  end: dateField("Last day").optional().describe("Last day (YYYY-MM-DD, UTC). Default: the newest day with data."),
  outlet: outletEnum.optional().describe("Limit to one outlet. Default: the index across all outlets."),
  cursor: cursorField.optional(),
});

const seriesDay = z.object({
  date: z.string(),
  mean: z.number(),
  headlines: z.number(),
  in_progress: z.boolean().optional(),
});

export const getDailySeriesOutput = z.object({
  ...meta,
  scale: z.string(),
  outlet: z.string().nullable(),
  start: z.string(),
  end: z.string(),
  summary: windowOut
    .nullable()
    .describe("Headline-weighted mean of the requested range, through `as_of` (the in-progress day is left out)."),
  page: z.object({ from: z.string(), to: z.string() }),
  days: z.array(seriesDay).describe("Days with data in this page, oldest first. Days with no headlines are omitted."),
  next_cursor: z.string().nullable(),
  url: z.string(),
});

export async function getDailySeries(
  ds: McpDataSource,
  input: z.infer<typeof getDailySeriesInput>
): Promise<z.infer<typeof getDailySeriesOutput>> {
  const { rows, today, last, first, newest } = await load(ds);
  const end = input.end ?? newest;
  const start = input.start ?? addDays(end, -29);
  if (start > end) throw new ToolInputError(`start (${start}) is after end (${end}).`);

  const pageFrom = input.cursor ? decodeCursor<string>("series", input.cursor, "string") : start;
  if (pageFrom < start || pageFrom > end) throw new ToolInputError("Cursor doesn't match this start/end. Repeat the call without `cursor`.");
  const lastOfPage = addDays(pageFrom, SERIES_PAGE_DAYS - 1);
  const pageTo = lastOfPage < end ? lastOfPage : end;

  const outlet = input.outlet ?? null;
  const days: z.infer<typeof seriesDay>[] = [];
  for (const d of rows) {
    if (d.date < pageFrom || d.date > pageTo) continue;
    const s = outlet ? d.by_source[outlet] : { mean: d.mean, count: d.count };
    if (!s || s.count === 0) continue;
    days.push({ date: d.date, mean: r(s.mean), headlines: s.count, ...(d.date >= today ? { in_progress: true } : {}) });
  }

  // Summary over the whole requested range, through the last complete day.
  const sumTo = end < last.date ? end : last.date;
  let summary: z.infer<typeof windowOut> | null = null;
  if (start <= sumTo) {
    if (outlet) {
      const slice = rows.filter((d) => d.date >= start && d.date <= sumTo);
      const row = aggregate(slice).bySource.find((o) => o.source === outlet);
      summary = {
        from: start,
        to: sumTo,
        mean: row ? r(row.mean) : null,
        headlines: row?.count ?? 0,
        days_with_data: slice.filter((d) => (d.by_source[outlet]?.count ?? 0) > 0).length,
      };
    } else {
      summary = windowMean(rows, start, sumTo);
    }
  }

  if (days.length === 0 && !input.cursor && (end < first || start > newest)) {
    throw new ToolInputError(`No data between ${start} and ${end}. The index covers ${first} to ${newest}.`);
  }

  return {
    as_of: last.date,
    attribution: ATTRIBUTION,
    scale: SCALE,
    outlet,
    start,
    end,
    summary,
    page: { from: pageFrom, to: pageTo },
    days,
    next_cursor: pageTo < end ? encodeCursor("series", addDays(pageTo, 1)) : null,
    url: outlet ? `${SITE_URL}/leaderboard` : `${SITE_URL}/`,
  };
}

// ── get_outlet_rankings ──

const WINDOWS = [
  { key: "last_30_days", days: 30 },
  { key: "last_365_days", days: 365 },
  { key: "all_time", days: 0 },
] as const;

export const getOutletRankingsInput = z.object({
  window: z
    .enum(["last_30_days", "last_365_days", "all_time"])
    .optional()
    .describe("One window. Default: all three."),
});

export const getOutletRankingsOutput = z.object({
  ...meta,
  scale: z.string(),
  weighting: z.string(),
  windows: z.array(
    z.object({
      window: z.string(),
      from: z.string(),
      to: z.string(),
      outlets: z.array(
        z.object({
          rank: z.number(),
          outlet: z.string(),
          mean: z.number(),
          headlines: z.number(),
          low_count: z.boolean().describe(`Fewer than ${MIN_HEADLINES_TO_NAME} headlines in the window; the mean is noisy.`),
        })
      ),
    })
  ),
  url: z.string(),
});

export async function getOutletRankings(
  ds: McpDataSource,
  input: z.infer<typeof getOutletRankingsInput>
): Promise<z.infer<typeof getOutletRankingsOutput>> {
  const { rows, last, first } = await load(ds);
  const chosen = WINDOWS.filter((w) => !input.window || w.key === input.window);
  return {
    as_of: last.date,
    attribution: ATTRIBUTION,
    scale: SCALE,
    weighting: "Headline-weighted mean of each outlet's headlines in the window, ranked most positive to most critical.",
    windows: chosen.map((w) => {
      const from = w.days === 0 ? first : addDays(last.date, -w.days);
      return {
        window: w.key,
        from: from < first ? first : from,
        to: last.date,
        outlets: outletRanking(rows, w.days, last.date).map((row, i) => ({
          rank: i + 1,
          outlet: row.source,
          mean: r(row.mean),
          headlines: row.count,
          low_count: row.count < MIN_HEADLINES_TO_NAME,
        })),
      };
    }),
    url: `${SITE_URL}/leaderboard`,
  };
}

// ── get_day ──

export const getDayInput = z.object({
  date: dateField("The day"),
  outlet: outletEnum.optional().describe("Only this outlet's headlines. The day's totals still cover every outlet."),
  sort: z
    .enum(["newest", "most_positive", "most_negative"])
    .optional()
    .describe("Headline order. Default: newest."),
  limit: z.number().int().min(1).max(DAY_PAGE_MAX).optional().describe(`Headlines per page, 1–${DAY_PAGE_MAX}. Default ${DAY_PAGE_DEFAULT}.`),
  cursor: cursorField.optional(),
});

export const getDayOutput = z.object({
  ...meta,
  scale: z.string(),
  date: z.string(),
  in_progress: z.boolean(),
  mean: z.number(),
  headlines_total: z.number(),
  positive: z.number(),
  neutral: z.number(),
  negative: z.number(),
  by_outlet: z.array(outletMean),
  outlet: z.string().nullable(),
  sort: z.string(),
  matching: z.number().describe("Headlines matching the outlet filter."),
  headlines: z.array(headlineOut),
  next_cursor: z.string().nullable(),
  url: z.string(),
});

export async function getDay(
  ds: McpDataSource,
  input: z.infer<typeof getDayInput>
): Promise<z.infer<typeof getDayOutput>> {
  const { rows, today, last, first, newest } = await load(ds);
  const day = rows.find((d) => d.date === input.date);
  if (!day) {
    throw new ToolInputError(
      `No index reading for ${input.date}. The index covers ${first} to ${newest}; a day with no collected headlines has no reading.`
    );
  }

  const sort = input.sort ?? "newest";
  const limit = input.limit ?? DAY_PAGE_DEFAULT;
  const offset = input.cursor ? decodeCursor<number>("day", input.cursor, "number") : 0;

  let hs = await ds.dayHeadlines(input.date);
  if (input.outlet) hs = hs.filter((h) => h.source === input.outlet);
  if (sort === "most_positive") hs = [...hs].sort((a, b) => b.score - a.score);
  if (sort === "most_negative") hs = [...hs].sort((a, b) => a.score - b.score);
  const page = hs.slice(offset, offset + limit);

  return {
    as_of: last.date,
    attribution: HEADLINE_ATTRIBUTION,
    scale: SCALE,
    date: day.date,
    in_progress: day.date >= today,
    mean: r(day.mean),
    headlines_total: day.count,
    positive: day.pos,
    neutral: day.neu,
    negative: day.neg,
    by_outlet: byOutlet(day),
    outlet: input.outlet ?? null,
    sort,
    matching: hs.length,
    headlines: page.map(toHeadline),
    next_cursor: offset + limit < hs.length ? encodeCursor("day", offset + limit) : null,
    url: `${SITE_URL}/day/${day.date}`,
  };
}

// ── search_headlines ──

export const searchHeadlinesInput = z.object({
  query: z
    .string()
    .min(2)
    .max(100)
    .describe(`Words to find in headline titles (case-insensitive; every word must appear; up to ${SEARCH_MAX_TERMS} words).`),
  start: dateField("Earliest day").optional().describe("Earliest day (YYYY-MM-DD, UTC). Default: the start of the data."),
  end: dateField("Latest day").optional().describe("Latest day (YYYY-MM-DD, UTC). Default: the newest day with data."),
  outlet: outletEnum.optional().describe("Only this outlet."),
  limit: z.number().int().min(1).max(SEARCH_PAGE_MAX).optional().describe(`Results per page, 1–${SEARCH_PAGE_MAX}. Default ${SEARCH_PAGE_DEFAULT}.`),
  cursor: cursorField.optional(),
});

export const searchHeadlinesOutput = z.object({
  ...meta,
  scale: z.string(),
  query: z.string(),
  terms: z.array(z.string()),
  start: z.string(),
  end: z.string(),
  outlet: z.string().nullable(),
  matching: z.number().describe("Headlines matching the query in the date range, in all (pages stop after the result cap)."),
  results: z.array(headlineOut).describe("Matching headlines, newest first."),
  next_cursor: z.string().nullable(),
  note: z.string().nullable(),
});

/** Split a query into LIKE-safe terms: wildcards and escapes removed, 2+ characters each. */
export function searchTerms(query: string): string[] {
  const terms = query
    .replace(/[%_*\\]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  return [...new Set(terms.map((t) => t.toLowerCase()))].slice(0, SEARCH_MAX_TERMS);
}

export async function searchHeadlinesTool(
  ds: McpDataSource,
  input: z.infer<typeof searchHeadlinesInput>
): Promise<z.infer<typeof searchHeadlinesOutput>> {
  const { last, first, newest } = await load(ds);
  const terms = searchTerms(input.query);
  if (terms.length === 0) throw new ToolInputError("The query needs at least one word of two or more characters.");
  const start = input.start ?? first;
  const end = input.end ?? newest;
  if (start > end) throw new ToolInputError(`start (${start}) is after end (${end}).`);

  const limit = input.limit ?? SEARCH_PAGE_DEFAULT;
  const offset = input.cursor ? decodeCursor<number>("search", input.cursor, "number") : 0;
  if (offset >= SEARCH_MAX_RESULTS) {
    throw new ToolInputError(`Search pages stop after ${SEARCH_MAX_RESULTS} results. Narrow the dates, add a word, or pick an outlet.`);
  }
  const take = Math.min(limit, SEARCH_MAX_RESULTS - offset);

  const { rows: found, total } = await ds.search({ terms, since: start, until: end, source: input.outlet ?? null, offset, limit: take });
  const more = found.length > take;
  const atCap = offset + take >= SEARCH_MAX_RESULTS;
  const capped = total > SEARCH_MAX_RESULTS;

  return {
    as_of: last.date,
    attribution: HEADLINE_ATTRIBUTION,
    scale: SCALE,
    query: input.query,
    terms,
    start,
    end,
    outlet: input.outlet ?? null,
    matching: total,
    results: found.slice(0, take).map(toHeadline),
    next_cursor: more && !atCap ? encodeCursor("search", offset + take) : null,
    note: capped
      ? `${total} headlines match, but pages stop after the newest ${SEARCH_MAX_RESULTS}, so the results won't reach back to ${start}. To cover the whole range, search shorter date ranges, add a word, or pick an outlet.`
      : found.length === 0
        ? "No headline titles match every word. Titles only are searched, not article text."
        : null,
  };
}

// ── get_methodology ──

export const getMethodologyOutput = z.object({
  ...meta,
  data_starts: z.string(),
  outlets: z.array(z.string()),
  sections: z.array(z.object({ topic: z.string(), text: z.string() })),
  links: z.object({ methodology: z.string(), data: z.string(), findings: z.string() }),
});

export async function getMethodology(ds: McpDataSource): Promise<z.infer<typeof getMethodologyOutput>> {
  const { last, first } = await load(ds);
  return {
    as_of: last.date,
    attribution: ATTRIBUTION,
    data_starts: first,
    outlets: [...SOURCES],
    sections: [
      {
        topic: "What is measured",
        text: `Each AI-related headline from ${SOURCES.length} outlets is scored for its stance toward AI on a scale from -1.0 (anti-AI) to +1.0 (pro-AI). Stance is not word tone: "Anthropic Wins Court Order Pausing Ban" scores positive because it is a win for an AI company. A day's index value is the mean of that day's headline scores. A single headline scoring within ±${NEUTRAL_BAND} counts as neutral in the positive / neutral / negative counts; that band sorts headlines and is not a threshold for daily, monthly or yearly means.`,
      },
      {
        topic: "Scoring model",
        text: `${SCORER_NAME} (${SCORER_MODEL_ID}) reads each headline's title and summary and returns a score, a one-line reason, and whether AI is actually the subject. Stories where AI is incidental (phone reviews, market wraps) are kept on record but left out of the index. A lexicon fallback (VADER) scores the rare headline the model can't; those have no reason. The whole history, back to ${first}, was rescored with this model when it was adopted in December 2026, so the series has no seam from a model change.`,
      },
      {
        topic: "Weighting",
        text: "Daily, weekly, period and outlet means are headline-weighted: each headline counts once, so outlets that publish more (Bloomberg is over a third of 2026's headlines) move the index more. The site's year and findings pages also give day-averaged and equal-weight-by-outlet figures.",
      },
      {
        topic: "Days and time",
        text: "Days are UTC calendar days. The newest day keeps filling in through the day, so figures quote the last complete day (`as_of`) and mark the current day as in progress.",
      },
      {
        topic: "Collection eras",
        text: `Headlines dated ${first} to ${LAST_BACKFILL_DAY} were collected after the fact from a news-search API (NewsAPI.ai). Live collection from each outlet's RSS feed began ${RSS_INGEST_START} and is the only source after ${LAST_BACKFILL_DAY}. The two methods pick different stories (RSS reads about +0.08 higher on matched outlet-days), so any comparison across spring 2026 mixes method with time and should say so.`,
      },
      {
        topic: "Limitations",
        text: "Every score is one model's reading of one prompt; the aggregate trend is more reliable than any single score. Thin days (under about 10 headlines) and outlets with few headlines in a window swing widely. RSS feeds keep about a week of history, so a long ingest outage would lose headlines permanently. The index reflects what these outlets published, not public opinion.",
      },
      {
        topic: "Citing",
        text: "Cite as: AI Sentiment Index (sentimentindex.ai), by Veteran Design, with the date the figure refers to. Link to the day page (sentimentindex.ai/day/YYYY-MM-DD) for a single day.",
      },
    ],
    links: {
      methodology: `${SITE_URL}/methodology`,
      data: `${SITE_URL}/data`,
      findings: `${SITE_URL}/findings`,
    },
  };
}
