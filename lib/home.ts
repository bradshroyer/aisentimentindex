import type { DailyScore } from "./types";
import { addDays } from "./bucketing";
import { between, periodStats } from "./stats";

// Numbers behind the homepage's opening (components/HomeLead.tsx) and the
// chart's 7-day line. Pure functions over daily_scores.

export const LEAD_DAYS = 7;
/**
 * Shares this close (in points) are called a split, not a lean. A week holds
 * 230–480 headlines, so two standard errors on either gap is 8–10 points;
 * anything smaller is not worth a sentence.
 */
const SPLIT_POINTS = 10;
/** A smaller week-to-week move in the critical share is called "about the same". */
const CHANGE_POINTS = 8;

export interface WeekLead {
  from: string;
  to: string;
  count: number;
  /** Headline-weighted mean, the same figure the chart's line ends on. */
  mean: number;
  positive: number;
  critical: number;
  /** "AI coverage was split this week" */
  claim: string;
  /** Comparison with the 7 days before, or null when that week is incomplete. */
  change: string | null;
}

/** Whole-number percentages of positive and critical headlines in a period. */
function shares(days: DailyScore[]): { positive: number; critical: number } {
  const total = days.reduce((n, d) => n + d.pos + d.neg + d.neu, 0);
  const pct = (key: "pos" | "neg") => (total === 0 ? 0 : Math.round((days.reduce((n, d) => n + d[key], 0) / total) * 100));
  return { positive: pct("pos"), critical: pct("neg") };
}

/** The opening sentence's numbers for the 7 days ending on `through` (the last complete day). */
export function weekLead(dailyScores: DailyScore[], through: string): WeekLead | null {
  const from = addDays(through, -(LEAD_DAYS - 1));
  const week = periodStats(dailyScores, { from, to: through });
  if (week.headlineWeighted === null) return null;
  const { positive, critical } = shares(between(dailyScores, from, through));

  const lean = positive - critical;
  // The mean printed under the claim must not contradict it.
  const agrees = Math.sign(Math.round(week.headlineWeighted * 100)) === Math.sign(lean);
  const claim =
    Math.abs(lean) < SPLIT_POINTS || !agrees
      ? "AI coverage is split"
      : lean > 0
        ? "AI coverage leans positive"
        : "AI coverage leans critical";

  const priorDays = between(dailyScores, addDays(from, -LEAD_DAYS), addDays(from, -1)).filter((d) => d.count > 0);
  let change: string | null = null;
  if (priorDays.length >= LEAD_DAYS - 1) {
    const before = shares(priorDays).critical;
    const diff = critical - before;
    change =
      Math.abs(diff) < CHANGE_POINTS
        ? `About the same as the week before, when ${before}% were critical.`
        : `${diff > 0 ? "More" : "Less"} critical than the week before, when ${before}% were.`;
  }
  return { from, to: through, count: week.count, mean: week.headlineWeighted, positive, critical, claim, change };
}

/**
 * Trailing 7-day, headline-weighted average for each date, read from the whole
 * series so the first points of a short view still cover seven days. Null for
 * the day in progress, and where the series doesn't reach back a full week.
 */
export function trailingAverage(
  dailyScores: DailyScore[],
  dates: string[],
  source: string,
  todayUtc: string
): (number | null)[] {
  const first = dailyScores[0]?.date;
  const byDate = new Map(dailyScores.map((d) => [d.date, d]));
  return dates.map((date) => {
    if (!first || date >= todayUtc || addDays(date, -(LEAD_DAYS - 1)) < first) return null;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < LEAD_DAYS; i++) {
      const day = byDate.get(addDays(date, -i));
      const stats = source === "All" ? day : day?.by_source[source];
      if (!stats) continue;
      sum += stats.mean * stats.count;
      count += stats.count;
    }
    return count > 0 ? sum / count : null;
  });
}
