import type { DailyScore } from "./types";
import { TIME_RANGES } from "./types";
import { addDays } from "./bucketing";
import { aggregate, MIN_HEADLINES_FOR_MONTH_SOURCE, type SourceRow } from "./recaps";
import { formatMagnitude, formatScore, longDate, shortDate } from "./format";

export interface LeaderboardRow {
  source: string;
  mean: number;
  count: number;
  series: number[];
}

/** Range length in days (0 = all time) → ranked rows. */
export type LeaderboardByRange = Record<number, LeaderboardRow[]>;

function windowedScores(dailyScores: DailyScore[], rangeDays: number): DailyScore[] {
  if (rangeDays === 0 || dailyScores.length === 0) return dailyScores;
  const last = dailyScores[dailyScores.length - 1].date;
  const cutoffStr = addDays(last, -rangeDays);
  return dailyScores.filter((d) => d.date >= cutoffStr);
}

export function computeLeaderboard(
  dailyScores: DailyScore[],
  rangeDays: number
): LeaderboardRow[] {
  const windowed = windowedScores(dailyScores, rangeDays);
  const agg = new Map<
    string,
    { sum: number; count: number; daily: { mean: number; count: number }[] }
  >();

  for (const d of windowed) {
    for (const [src, stats] of Object.entries(d.by_source)) {
      if (!stats || stats.count === 0) continue;
      let a = agg.get(src);
      if (!a) {
        a = { sum: 0, count: 0, daily: [] };
        agg.set(src, a);
      }
      a.sum += stats.mean * stats.count;
      a.count += stats.count;
      a.daily.push({ mean: stats.mean, count: stats.count });
    }
  }

  const rows: LeaderboardRow[] = [];
  for (const [source, a] of agg) {
    if (a.count === 0) continue;
    const target = 24;
    const step = Math.max(1, Math.ceil(a.daily.length / target));
    const series: number[] = [];
    for (let i = 0; i < a.daily.length; i += step) {
      const slice = a.daily.slice(i, i + step);
      const wSum = slice.reduce((s, x) => s + x.mean * x.count, 0);
      const wN = slice.reduce((s, x) => s + x.count, 0);
      series.push(wN > 0 ? Math.round((wSum / wN) * 1000) / 1000 : 0);
    }
    rows.push({ source, mean: a.sum / a.count, count: a.count, series });
  }

  rows.sort((a, b) => b.mean - a.mean);
  return rows;
}

/**
 * Rank every outlet for every range up front on the server, so the page ships
 * a few KB of rows instead of the full per-source daily history.
 */
export function computeLeaderboards(dailyScores: DailyScore[]): LeaderboardByRange {
  return Object.fromEntries(
    TIME_RANGES.map((r) => [r.days, computeLeaderboard(dailyScores, r.days)])
  );
}

// ── Server-side summary for /leaderboard ──
// Generated sentences, not editorial (same rule as lib/recaps.ts): every
// clause restates a number that is also on the page — the ranking table for
// the past year, or the 90-day comparison table under it.

/** The page's headline window: the "1Y" range, as in /api/v1/outlets last_365_days. */
export const LEAD_RANGE_DAYS = 365;
/** Length of each side of the "recent vs prior" comparison. */
export const COMPARE_DAYS = 90;
/** An outlet needs this many headlines in a window before prose names it. */
export const MIN_HEADLINES_TO_NAME = 30;

const FLAT = 0.02;

/** First and last date with data inside a range window. */
export function windowBounds(
  dailyScores: DailyScore[],
  rangeDays: number
): { since: string; until: string } | null {
  const w = windowedScores(dailyScores, rangeDays);
  if (w.length === 0) return null;
  return { since: w[0].date, until: w[w.length - 1].date };
}

export interface ComparisonRow {
  source: string;
  recent: SourceRow | null;
  prior: SourceRow | null;
}

export interface WindowComparison {
  recent: { since: string; until: string; mean: number; count: number };
  prior: { since: string; until: string; mean: number; count: number };
  /** Every outlet seen in either window, ordered by its recent mean (most positive first). */
  rows: ComparisonRow[];
}

/**
 * The last `days` days of data (ending on the newest date) against the `days`
 * before them. Headline-weighted, the same math as the ranking table.
 */
export function compareWindows(
  dailyScores: DailyScore[],
  days = COMPARE_DAYS
): WindowComparison | null {
  if (dailyScores.length === 0) return null;
  const last = dailyScores[dailyScores.length - 1].date;
  const recentSince = addDays(last, -(days - 1));
  const priorUntil = addDays(recentSince, -1);
  const priorSince = addDays(recentSince, -days);
  const recentDays = dailyScores.filter((d) => d.date >= recentSince);
  const priorDays = dailyScores.filter((d) => d.date >= priorSince && d.date <= priorUntil);
  if (recentDays.length === 0 || priorDays.length === 0) return null;

  const recent = aggregate(recentDays);
  const prior = aggregate(priorDays);
  const recentBy = new Map(recent.bySource.map((r) => [r.source, r]));
  const priorBy = new Map(prior.bySource.map((r) => [r.source, r]));
  const names = new Set([...recentBy.keys(), ...priorBy.keys()]);
  const rows = [...names]
    .map((source) => ({
      source,
      recent: recentBy.get(source) ?? null,
      prior: priorBy.get(source) ?? null,
    }))
    .sort(
      (a, b) =>
        (b.recent?.mean ?? -Infinity) - (a.recent?.mean ?? -Infinity) ||
        a.source.localeCompare(b.source)
    );

  return {
    recent: { since: recentSince, until: last, mean: recent.mean, count: recent.count },
    prior: { since: priorSince, until: priorUntil, mean: prior.mean, count: prior.count },
    rows,
  };
}

/** "Sep 4 – Dec 2, 2026" (the year on the start only when it differs). */
export function rangeLabel(since: string, until: string): string {
  const sameYear = since.slice(0, 4) === until.slice(0, 4);
  return `${shortDate(since, !sameYear)} – ${shortDate(until, true)}`;
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
}

export interface LeaderboardSummary {
  /** The dated answer to the page's question, as one sentence. */
  lead: string;
  /** 2–3 follow-up sentences: spread, headline count, change vs the prior 90 days. */
  sentences: string[];
  /** Short form of the lead for the meta description. */
  description: string;
}

/**
 * Prose for the top of /leaderboard. `rows` is the past-year ranking (most
 * positive first) — the same rows the table and /api/v1/outlets show.
 */
export function leaderboardSummary(
  rows: LeaderboardRow[],
  bounds: { since: string; until: string },
  comparison: WindowComparison | null
): LeaderboardSummary | null {
  const named = rows.filter((r) => r.count >= MIN_HEADLINES_TO_NAME);
  if (named.length < 2) return null;
  const top = named[0];
  const bottom = named[named.length - 1];
  const qualifier =
    named.length < rows.length ? ` with at least ${MIN_HEADLINES_TO_NAME} headlines` : "";

  const lead =
    `As of ${longDate(bounds.until)}, ${bottom.source} is the most critical of AI among the ` +
    `${named.length} news outlets this index tracks${qualifier}: its AI headlines over the past year ` +
    `averaged ${formatScore(bottom.mean)} on a scale from −1 (critical of AI) to +1 (positive about AI). ` +
    `${top.source} is the most positive, at ${formatScore(top.mean)}.`;

  const sentences: string[] = [];

  // Counted on the rounded score, so it matches the signs shown in the table.
  const below = rows.filter((r) => Math.round(r.mean * 100) < 0).length;
  const nextCritical = named.slice(-3, -1).reverse();
  let spread =
    `That is a spread of ${formatMagnitude(top.mean - bottom.mean)} between ` +
    (qualifier ? "those two" : "the two ends of the table");
  spread +=
    below === 0
      ? "; no outlet averages below zero."
      : below === rows.length
      ? "; every outlet averages below zero."
      : `, and ${below} of the ${rows.length} outlets average below zero.`;
  if (nextCritical.length === 2 && nextCritical[1].source !== top.source) {
    spread += ` After ${bottom.source}, the most critical are ${nextCritical[0].source} (${formatScore(nextCritical[0].mean)}) and ${nextCritical[1].source} (${formatScore(nextCritical[1].mean)}).`;
  }
  sentences.push(spread);

  const total = rows.reduce((s, r) => s + r.count, 0);
  const byCount = [...rows].sort((a, b) => b.count - a.count);
  const most = byCount[0];
  const fewest = byCount[byCount.length - 1];
  sentences.push(
    `The ranking rests on ${plural(total, "headline")} dated ${longDate(bounds.since)} to ${longDate(bounds.until)}, ` +
      `from ${plural(most.count, "headline")} for ${most.source} to ${fewest.count.toLocaleString("en-US")} for ${fewest.source}.`
  );

  if (comparison) {
    const { recent, prior } = comparison;
    const delta = recent.mean - prior.mean;
    const change =
      Math.abs(delta) < FLAT
        ? `about level with the ${formatScore(prior.mean)} of the 90 days before`
        : `${formatMagnitude(delta)} ${delta > 0 ? "higher" : "lower"} than the ${formatScore(prior.mean)} of the 90 days before`;
    let s =
      `Over the last 90 days (${rangeLabel(recent.since, recent.until)}), headlines from all outlets together averaged ` +
      `${formatScore(recent.mean)}, ${change}.`;

    const movers = comparison.rows
      .filter(
        (r) =>
          r.recent && r.prior &&
          r.recent.count >= MIN_HEADLINES_FOR_MONTH_SOURCE &&
          r.prior.count >= MIN_HEADLINES_FOR_MONTH_SOURCE
      )
      .map((r) => ({ ...r, delta: r.recent!.mean - r.prior!.mean }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const mover = movers[0];
    if (mover && Math.abs(mover.delta) >= FLAT) {
      s +=
        ` Among outlets with at least ${MIN_HEADLINES_FOR_MONTH_SOURCE} headlines in both periods, ${mover.source} moved the most, ` +
        `from ${formatScore(mover.prior!.mean)} to ${formatScore(mover.recent!.mean)}.`;
    }
    sentences.push(s);
  }

  const description =
    `As of ${shortDate(bounds.until, true)}, ${bottom.source} is the most critical of ${named.length} news outlets${qualifier} toward AI ` +
    `(${formatScore(bottom.mean)} over the past year) and ${top.source} the most positive (${formatScore(top.mean)}).`;

  return { lead, sentences, description };
}
