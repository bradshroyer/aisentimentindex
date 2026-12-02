import type { DailyScore } from "@/lib/types";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { addDays } from "@/lib/bucketing";
import { formatScore, longDate, monthLabel } from "@/lib/format";
import { aggregate, outletDirectionSentence, yearLabel, type SourceRow } from "@/lib/recaps";
import { LEAD_RANGE_DAYS } from "@/lib/leaderboard";
import {
  FIRST_RSS_ONLY_MONTH,
  RSS_INGEST_START,
  clip,
  monthlySeries,
  outletDirection,
  outletRanking,
  periodStats,
  rssEraSeries,
  yearBounds,
  yearOverYearChecks,
  type MethodCheck,
  type MonthPoint,
  type PeriodStats,
} from "@/lib/stats";

// The numbers behind /findings, computed from daily_scores at render time
// through the last complete day. Every sentence is generated from these
// values and nothing else, so the page restates the data rather than
// interpreting it; scripts/check_claims.py checks the same figures against
// the public API and the dataset.

/** An outlet needs this many headlines in the window before a finding names it. */
const MIN_TO_NAME = 30;
/** A year needs this many days of data before it leads the comparison. */
const MIN_DAYS_FOR_YEAR = 90;
/** Recent window for "right now" findings. */
export const RECENT_DAYS = 30;

const n = (x: number) => x.toLocaleString("en-US");
const pct = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

/** Same bands as the recaps: ±0.05 neutral, "mildly" up to ±0.15. */
export function toneWords(mean: number): string {
  if (Math.abs(mean) <= 0.05) return "close to neutral";
  const strength = Math.abs(mean) < 0.15 ? "mildly" : "net";
  return `${strength} ${mean > 0 ? "positive" : "negative"} toward AI`;
}

export interface Findings {
  through: string;
  firstDate: string;
  total: { count: number; days: number };
  year: number;
  yearStats: PeriodStats;
  yearPartial: boolean;
  prev: PeriodStats | null;
  outlets: ReturnType<typeof outletDirection> | null;
  checks: MethodCheck[] | null;
  ranking: { since: string; rows: SourceRow[] };
  recent: PeriodStats;
  priorRecent: PeriodStats;
  rssEra: MonthPoint[];
  firstNegative: { headline: MonthPoint | null; day: MonthPoint | null; equal: MonthPoint | null };
  biggestShare: { source: string; share: number; mean: number } | null;
  yearSplit: { pos: number; neg: number; count: number };
}

export function computeFindings(dailyScores: DailyScore[], through: string): Findings {
  const upTo = dailyScores.filter((d) => d.date <= through);
  const all = aggregate(upTo);

  // Lead with the current year once it has enough days; until then, the
  // last full year.
  let year = parseInt(through.slice(0, 4), 10);
  if (periodStats(upTo, clip(yearBounds(year), through)).days < MIN_DAYS_FOR_YEAR) year -= 1;
  const bounds = clip(yearBounds(year), through);
  const yearStats = periodStats(upTo, bounds);
  const prevStats = periodStats(upTo, yearBounds(year - 1));
  const prev = prevStats.count > 0 ? prevStats : null;

  const since = addDays(through, -LEAD_RANGE_DAYS);
  const recentFrom = addDays(through, -(RECENT_DAYS - 1));
  const months = monthlySeries(upTo, { from: upTo[0]?.date ?? through, to: through }).filter((m) => !m.partial);
  const first = (key: "headlineWeighted" | "dayAveraged" | "equalWeight") =>
    months.find((m) => (m[key] ?? 0) < 0) ?? null;

  const yearDays = upTo.filter((d) => d.date >= bounds.from && d.date <= bounds.to);
  const split = aggregate(yearDays);
  const top = [...yearStats.outlets].sort((a, b) => b.count - a.count)[0];

  return {
    through,
    firstDate: upTo[0]?.date ?? through,
    total: { count: all.count, days: upTo.filter((d) => d.count > 0).length },
    year,
    yearStats,
    yearPartial: bounds.to < `${year}-12-31`,
    prev,
    outlets: prev ? outletDirection(upTo, yearBounds(year - 1), bounds) : null,
    checks: yearOverYearChecks(upTo, year, through),
    ranking: {
      since,
      rows: outletRanking(upTo, LEAD_RANGE_DAYS, through).filter((r) => r.count >= MIN_TO_NAME),
    },
    recent: periodStats(upTo, { from: recentFrom, to: through }),
    priorRecent: periodStats(upTo, { from: addDays(recentFrom, -RECENT_DAYS), to: addDays(recentFrom, -1) }),
    rssEra: rssEraSeries(upTo, through).filter((m) => !m.partial),
    firstNegative: { headline: first("headlineWeighted"), day: first("dayAveraged"), equal: first("equalWeight") },
    biggestShare:
      top && yearStats.count > 0
        ? { source: top.source, share: top.count / yearStats.count, mean: top.mean }
        : null,
    yearSplit: { pos: split.pos, neg: split.neg, count: split.count },
  };
}

// ── Sentences ──

export interface Finding {
  id: string;
  /** One or two generated sentences. */
  text: string;
  /** Where the number comes from on the site. */
  href: string;
  linkLabel: string;
}

/** "May–July 2026", or "December 2025–February 2026" across a year. */
function monthSpan(from: string, to: string): string {
  const [a, b] = [monthLabel(from.slice(0, 7)), monthLabel(to.slice(0, 7))];
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${a}–${b}`;
  return `${a.split(" ")[0]}–${b}`;
}

function checkSentence(f: Findings): string | null {
  if (!f.checks) return null;
  const pre = f.checks.find((c) => c.key === "pre-rss");
  const rss = f.checks.find((c) => c.key === "rss-only");
  const parts: string[] = [];
  if (pre) parts.push(`${pre.outlets.lower} of ${pre.outlets.compared} outlets were lower in the same weeks of each year before live collection began`);
  if (rss) parts.push(`${rss.outlets.lower} of ${rss.outlets.compared} fell within live RSS collection alone, from ${monthSpan(rss.before.from, rss.before.to)} to ${monthSpan(rss.after.from, rss.after.to)}`);
  if (parts.length === 0) return null;
  return `Holding the collection method fixed, ${parts.join("; ")}.`;
}

/** The collection caveat that goes with any comparison across the 2026 switch. */
export function eraCaveat(prevYear: number): string {
  return `All of ${prevYear} was collected after the fact from a news-search backfill, and live RSS collection began on ${longDate(RSS_INGEST_START)}, so the year-over-year comparison mixes a change in coverage with a change in method.`;
}

/** "13 outlets", or "12 outlets with at least 30 headlines" when some fall short. */
export function rankedOutlets(count: number): string {
  return count === ACTIVE_SOURCE_COUNT ? `${count} outlets` : `${count} outlets with at least ${MIN_TO_NAME} headlines`;
}

export function buildFindings(f: Findings): Finding[] {
  const out: Finding[] = [];
  const label = yearLabel(f.year, f.yearPartial);
  const yearHref = `/year/${f.year}`;
  const y = f.yearStats;

  // 1. Outlets, year over year (the lead).
  if (f.prev && f.outlets) {
    const lead = outletDirectionSentence(f.outlets, label, String(f.year - 1));
    if (lead) {
      const crossesSwitch = f.checks !== null;
      const text = [lead, crossesSwitch ? eraCaveat(f.year - 1) : null, checkSentence(f)].filter(Boolean).join(" ");
      out.push({ id: "outlets-yoy", text, href: `${yearHref}#checks`, linkLabel: `${f.year} in review` });
    }
  }

  // 2. The index, year over year, in two weightings.
  if (f.prev && y.headlineWeighted !== null && f.prev.headlineWeighted !== null) {
    let text = `Headline-weighted, the index went from ${formatScore(f.prev.headlineWeighted, 3)} in ${f.year - 1} to ${formatScore(y.headlineWeighted, 3)} in ${label}, on a −1 (critical of AI) to +1 (positive) scale.`;
    if (f.prev.equalWeight !== null && y.equalWeight !== null) {
      text += ` Counting each outlet once, it went from ${formatScore(f.prev.equalWeight, 3)} to ${formatScore(y.equalWeight, 3)}.`;
    }
    if (f.checks) text += ` ${eraCaveat(f.year - 1)}`;
    out.push({ id: "index-yoy", text, href: yearHref, linkLabel: `${f.year} in review` });
  }

  // 3. Most critical and most positive outlet, past year.
  const rows = f.ranking.rows;
  if (rows.length >= 2) {
    const lo = rows[rows.length - 1];
    const hi = rows[0];
    out.push({
      id: "outlets-rank",
      text: `Over the past year (${longDate(f.ranking.since)} to ${longDate(f.through)}), ${lo.source} was the most critical toward AI of the ${rankedOutlets(rows.length)} (${formatScore(lo.mean)} across ${n(lo.count)} headlines) and ${hi.source} the most positive (${formatScore(hi.mean)} across ${n(hi.count)}).`,
      href: "/leaderboard",
      linkLabel: "Outlet rankings",
    });
  }

  // 4. The RSS-only era, month by month.
  const era = f.rssEra;
  if (era.length >= 3) {
    const a = era[0];
    const b = era[era.length - 1];
    const [sa, sb] = [formatScore(a.headlineWeighted), formatScore(b.headlineWeighted)];
    const moved = sa === sb ? `was ${sa} in both ${monthLabel(a.month)} and ${monthLabel(b.month)}` : `${b.headlineWeighted < a.headlineWeighted ? "fell" : "rose"} from ${sa} in ${monthLabel(a.month)} to ${sb} in ${monthLabel(b.month)}`;
    let text = `Within live RSS collection alone (every month since ${monthLabel(FIRST_RSS_ONLY_MONTH)}), the monthly index ${moved}, headline-weighted.`;
    const fn = f.firstNegative;
    if (fn.headline && fn.headline.month === b.month) {
      text += ` ${monthLabel(b.month)} was the first month since the series began with a negative headline-weighted mean`;
      const others: string[] = [];
      if (fn.day && fn.day.month < b.month) others.push(`${monthLabel(fn.day.month)} counting each day once`);
      if (fn.equal && fn.equal.month < b.month) others.push(`${monthLabel(fn.equal.month)} counting each outlet once`);
      text += others.length > 0 ? `. On other weightings the first negative month came earlier: ${others.join(", ")}.` : ".";
    }
    out.push({ id: "rss-era", text, href: `/monthly/${b.month}`, linkLabel: monthLabel(b.month) });
  }

  // 5. Volume: the biggest outlet's pull on the headline-weighted index.
  const big = f.biggestShare;
  if (big && big.share >= 0.25 && y.headlineWeighted !== null && y.equalWeight !== null) {
    out.push({
      id: "volume",
      text: `${big.source} supplied ${Math.round(big.share * 100)}% of AI headlines in ${label} and averaged ${formatScore(big.mean)}, against ${formatScore(y.headlineWeighted)} for all headlines. Counting every outlet once instead of every headline, ${label} reads ${formatScore(y.equalWeight)}.`,
      href: yearHref,
      linkLabel: `${f.year} in review`,
    });
  }

  // 6. Positive vs negative headlines this year.
  if (f.yearSplit.count > 0) {
    const { pos, neg, count } = f.yearSplit;
    out.push({
      id: "split",
      text: `In ${label}, ${pct(pos, count)} of ${n(count)} AI headlines read as positive toward AI and ${pct(neg, count)} as negative; the rest were neutral.`,
      href: yearHref,
      linkLabel: `${f.year} in review`,
    });
  }

  // 7. Right now.
  if (f.recent.headlineWeighted !== null) {
    let text = `Over the ${RECENT_DAYS} days to ${longDate(f.through)}, ${n(f.recent.count)} headlines averaged ${formatScore(f.recent.headlineWeighted)}, ${toneWords(f.recent.headlineWeighted)}`;
    if (f.priorRecent.headlineWeighted !== null) {
      text += `, against ${formatScore(f.priorRecent.headlineWeighted)} in the ${RECENT_DAYS} days before`;
    }
    out.push({ id: "recent", text: `${text}.`, href: "/", linkLabel: "Dashboard" });
  }

  // 8. Scale of the dataset.
  out.push({
    id: "scale",
    text: `Since ${longDate(f.firstDate)}, the index has scored ${n(f.total.count)} headlines about AI from ${ACTIVE_SOURCE_COUNT} outlets across ${n(f.total.days)} days; every one is in the public dataset with its score.`,
    href: "/data",
    linkLabel: "Data & API",
  });

  return out;
}
