import type { DailyScore } from "./types";
import {
  aggregate,
  summarizeMonths,
  MIN_HEADLINES_FOR_MONTH_SOURCE,
  type SourceRow,
} from "./recaps";
import { computeLeaderboards, type LeaderboardRow } from "./leaderboard";
import { addDays } from "./bucketing";

// Longer-range statistics for the year page, findings and launch copy. Pure
// functions over `daily_scores`, built on the same aggregation as the monthly
// recaps (lib/recaps.ts) and the leaderboard (lib/leaderboard.ts), so a number
// here can't disagree with those pages.
//
// Every function takes explicit, inclusive YYYY-MM-DD bounds. None of them
// knows what "today" is: callers pass the last complete day as `to` so an
// in-progress day never leaks into a headline number. scripts/check_claims.py
// computes the same figures in Python against the public API.
//
// Three weightings, and copy must say which one it quotes:
// - headline-weighted: every headline counts once. What the chart, the recaps
//   and the leaderboard show. Outlets that publish more move it more.
// - day-averaged: every day counts once (mean of the daily means).
// - equal-weight by outlet: every outlet counts once (mean of the outlets'
//   headline-weighted means), which removes the volume effect (Bloomberg is
//   over a third of 2026's headlines).

/** Outlets need this many headlines in a period to count toward the equal-weight mean. */
export const EQUAL_WEIGHT_MIN_HEADLINES = MIN_HEADLINES_FOR_MONTH_SOURCE;

// ── Collection eras ──
// Two collection methods feed `headlines` (see scripts/check_claims.py for how
// rows are told apart): a one-off NewsAPI.ai backfill covering 2025-01-01 →
// 2026-04-22, and the live RSS ingest from 2026-03-25. Days in between hold
// both. May 2026 is the first calendar month that is RSS only.

/** First day of live RSS ingest (first ingest 2026-03-25 17:47 UTC). */
export const RSS_INGEST_START = "2026-03-25";
/** Last day with backfilled headlines. */
export const LAST_BACKFILL_DAY = "2026-04-22";
/** First full calendar month collected by RSS alone. */
export const FIRST_RSS_ONLY_MONTH = "2026-05";

/**
 * A year in progress needs this many days with data before copy compares it
 * with the year before ("lower in 2027 so far than in 2026"); a few January
 * days are not a year. /findings, /methodology and /year share it.
 */
export const MIN_DAYS_FOR_YEAR_CLAIM = 90;

// ── Periods ──

export type Bounds = { from: string; to: string };

/** Days with `from <= date <= to`. */
export function between(days: DailyScore[], from: string, to: string): DailyScore[] {
  return days.filter((d) => d.date >= from && d.date <= to);
}

export function yearBounds(year: number): Bounds {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function halfYearBounds(year: number, half: 1 | 2): Bounds {
  return half === 1
    ? { from: `${year}-01-01`, to: `${year}-06-30` }
    : { from: `${year}-07-01`, to: `${year}-12-31` };
}

/** Clip a period so it ends no later than `through` (e.g. the last complete day). */
export function clip(b: Bounds, through: string): Bounds {
  return { from: b.from, to: b.to < through ? b.to : through };
}

/** Mean of the daily means, every day with headlines counting once. */
export function dayAveraged(days: DailyScore[]): number | null {
  const withData = days.filter((d) => d.count > 0);
  if (withData.length === 0) return null;
  return withData.reduce((s, d) => s + d.mean, 0) / withData.length;
}

/** Mean of per-outlet means, every outlet with enough headlines counting once. */
export function equalWeightMean(
  outlets: SourceRow[],
  minCount = EQUAL_WEIGHT_MIN_HEADLINES
): number | null {
  const eligible = outlets.filter((o) => o.count >= minCount);
  if (eligible.length === 0) return null;
  return eligible.reduce((s, o) => s + o.mean, 0) / eligible.length;
}

export interface PeriodStats extends Bounds {
  /** Days with at least one headline. */
  days: number;
  count: number;
  headlineWeighted: number | null;
  dayAveraged: number | null;
  equalWeight: number | null;
  /** Per-outlet headline-weighted means, most positive first. */
  outlets: SourceRow[];
}

export function periodStats(dailyScores: DailyScore[], b: Bounds): PeriodStats {
  const slice = between(dailyScores, b.from, b.to);
  const agg = aggregate(slice);
  return {
    from: b.from,
    to: b.to,
    days: slice.filter((d) => d.count > 0).length,
    count: agg.count,
    headlineWeighted: agg.count > 0 ? agg.mean : null,
    dayAveraged: dayAveraged(slice),
    equalWeight: equalWeightMean(agg.bySource),
    outlets: agg.bySource,
  };
}

/** One calendar year, cut off at `through` (pass the last complete day). */
export function yearStats(dailyScores: DailyScore[], year: number, through: string): PeriodStats {
  return periodStats(dailyScores, clip(yearBounds(year), through));
}

/** One half-year, cut off at `through`. */
export function halfYearStats(
  dailyScores: DailyScore[],
  year: number,
  half: 1 | 2,
  through: string
): PeriodStats {
  return periodStats(dailyScores, clip(halfYearBounds(year, half), through));
}

// ── Outlets ──

export interface OutletChange {
  source: string;
  before: SourceRow;
  after: SourceRow;
  /** after.mean − before.mean */
  delta: number;
}

/**
 * Per-outlet headline-weighted means in two periods and the change between
 * them, biggest drop first. Outlets short of `minCount` headlines in either
 * period are left out.
 */
export function outletChanges(
  dailyScores: DailyScore[],
  before: Bounds,
  after: Bounds,
  minCount = EQUAL_WEIGHT_MIN_HEADLINES
): OutletChange[] {
  const a = new Map(periodStats(dailyScores, before).outlets.map((o) => [o.source, o]));
  const out: OutletChange[] = [];
  for (const b of periodStats(dailyScores, after).outlets) {
    const prev = a.get(b.source);
    if (!prev || prev.count < minCount || b.count < minCount) continue;
    out.push({ source: b.source, before: prev, after: b, delta: b.mean - prev.mean });
  }
  return out.sort((x, y) => x.delta - y.delta);
}

/** Share of a period's headlines that came from one outlet (0–1). */
export function sourceShare(dailyScores: DailyScore[], source: string, b: Bounds): number | null {
  const stats = periodStats(dailyScores, b);
  if (stats.count === 0) return null;
  const row = stats.outlets.find((o) => o.source === source);
  return (row?.count ?? 0) / stats.count;
}

/**
 * The leaderboard as of `through`: outlets ranked over the `rangeDays` window
 * ending on that day (a TIME_RANGES length; 0 = all data up to `through`).
 */
export function outletRanking(
  dailyScores: DailyScore[],
  rangeDays: number,
  through: string
): LeaderboardRow[] {
  return computeLeaderboards(dailyScores.filter((d) => d.date <= through))[rangeDays] ?? [];
}

// ── Monthly series ──

export interface MonthPoint {
  /** YYYY-MM */
  month: string;
  count: number;
  headlineWeighted: number;
  dayAveraged: number | null;
  equalWeight: number | null;
  /** True when the data stops before the month's last day. */
  partial: boolean;
}

/**
 * One point per calendar month with data in [from, to], in all three
 * weightings. Pass the last complete day as `to`; the month containing it is
 * flagged partial unless it is the month's last day.
 */
export function monthlySeries(dailyScores: DailyScore[], b: Bounds): MonthPoint[] {
  return summarizeMonths(between(dailyScores, b.from, b.to)).map((m) => ({
    month: m.month,
    count: m.count,
    headlineWeighted: m.mean,
    dayAveraged: dayAveraged(m.days),
    equalWeight: equalWeightMean(m.bySource),
    partial: m.partial,
  }));
}

/** Equal-weight-by-outlet monthly series (the robustness line for Bloomberg's volume). */
export function equalWeightSeries(
  dailyScores: DailyScore[],
  b: Bounds
): { month: string; equalWeight: number | null; partial: boolean }[] {
  return monthlySeries(dailyScores, b).map(({ month, equalWeight, partial }) => ({
    month,
    equalWeight,
    partial,
  }));
}

/** Monthly series over the RSS-only era: May 2026 through `through`. */
export function rssEraSeries(dailyScores: DailyScore[], through: string): MonthPoint[] {
  return monthlySeries(dailyScores, { from: `${FIRST_RSS_ONLY_MONTH}-01`, to: through });
}

// ── Year over year, and whether the collection switch explains it ──
// The launch finding is "every outlet is lower in 2026 than in 2025". 2025 is
// all backfill and most of 2026 is RSS, so the published comparison mixes a
// change in coverage with a change in method. Two same-method checks go with
// it, both computable from daily_scores (scripts/check_claims.py runs the
// article-level versions):
// - before live collection: the same calendar weeks of each year, up to the
//   day before RSS ingest began, when headlines are (all but 5) backfill;
// - live RSS only: early vs late in the RSS-only era.

/** The RSS-only check's two windows (fixed, so the claim stays dated). */
export const RSS_CHECK_EARLY: Bounds = { from: "2026-05-01", to: "2026-07-31" };
export const RSS_CHECK_LATE: Bounds = { from: "2026-09-01", to: "2026-11-30" };

export interface OutletDirection {
  /** Outlets with at least EQUAL_WEIGHT_MIN_HEADLINES in both periods. */
  compared: number;
  lower: number;
  higher: number;
  changes: OutletChange[];
}

/** How many outlets read lower (and higher) in `after` than in `before`. */
export function outletDirection(dailyScores: DailyScore[], before: Bounds, after: Bounds): OutletDirection {
  const changes = outletChanges(dailyScores, before, after);
  return {
    compared: changes.length,
    lower: changes.filter((c) => c.delta < 0).length,
    higher: changes.filter((c) => c.delta > 0).length,
    changes,
  };
}

export interface MethodCheck {
  key: "published" | "pre-rss" | "rss-only";
  before: PeriodStats;
  after: PeriodStats;
  outlets: OutletDirection;
}

/**
 * The year-over-year comparison and its two same-method checks, for a year
 * whose previous year ended before live collection began (today: 2026 vs
 * 2025). Null for any other year, or when `through` is too early to have
 * data in every window. `through` is the last complete day.
 */
export function yearOverYearChecks(dailyScores: DailyScore[], year: number, through: string): MethodCheck[] | null {
  if (`${year - 1}-12-31` >= RSS_INGEST_START || `${year}-12-31` < RSS_INGEST_START) return null;
  const checks: MethodCheck[] = [];
  const add = (key: MethodCheck["key"], before: Bounds, after: Bounds) => {
    if (after.to > through) after = clip(after, through);
    if (after.from > after.to) return;
    checks.push({
      key,
      before: periodStats(dailyScores, before),
      after: periodStats(dailyScores, after),
      outlets: outletDirection(dailyScores, before, after),
    });
  };
  add("published", yearBounds(year - 1), clip(yearBounds(year), through));
  const dayBefore = addDays(RSS_INGEST_START, -1);
  add("pre-rss", { from: `${year - 1}-01-01`, to: `${year - 1}${dayBefore.slice(4)}` }, { from: `${year}-01-01`, to: dayBefore });
  if (through >= RSS_CHECK_LATE.to) add("rss-only", RSS_CHECK_EARLY, RSS_CHECK_LATE);
  return checks.length > 0 && checks[0].after.count > 0 ? checks : null;
}
