import { fetchDailyScores } from "@/lib/data";
import { lastCompleteDay, utcToday } from "@/lib/api";
import { addDays } from "@/lib/bucketing";
import { formatScore, longDate } from "@/lib/format";
import { LEAD_RANGE_DAYS } from "@/lib/leaderboard";
import { LAST_BACKFILL_DAY, RSS_INGEST_START, outletRanking, periodStats } from "@/lib/stats";
import { ACTIVE_SOURCE_COUNT, SOURCES } from "@/lib/types";
import { SCORER_NAME, SITE_URL } from "@/lib/site";
import { publishedNotes } from "@/lib/weekly";
import { CURATED, TRACKER } from "@/lib/neuralese";

// /llms.txt: a plain-text guide to the site for language models, with a
// "current state" block computed from daily_scores through the last
// complete day. A static route handler on the ingest cadence, like the JSON
// API (lib/api.ts): it never reads the request, so the CDN serves it and the
// database sees at most one query per revalidation.
export const revalidate = 21600;

/** An outlet needs this many headlines in the past year to be named. */
const MIN_TO_NAME = 30;

function currentState(dailyScores: Awaited<ReturnType<typeof fetchDailyScores>>): string[] {
  const last = lastCompleteDay(dailyScores, utcToday());
  if (!last) return [];
  const through = last.date;
  const mean = (days: number) =>
    periodStats(dailyScores, { from: addDays(through, -(days - 1)), to: through });
  const w7 = mean(7);
  const w30 = mean(30);
  const ranked = outletRanking(dailyScores, LEAD_RANGE_DAYS, through).filter((r) => r.count >= MIN_TO_NAME);
  const lines = [`## Current state as of ${longDate(through)} (the last complete day)`, ""];
  lines.push(
    `- Last complete day: ${formatScore(last.mean)} across ${last.count} headlines${last.count < 5 ? " (a thin day; the 7- and 30-day figures are steadier)" : ""} (${SITE_URL}/day/${through})`
  );
  if (w7.headlineWeighted !== null) {
    lines.push(`- Last 7 days: ${formatScore(w7.headlineWeighted)} across ${w7.count.toLocaleString("en-US")} headlines`);
  }
  if (w30.headlineWeighted !== null) {
    lines.push(`- Last 30 days: ${formatScore(w30.headlineWeighted)} across ${w30.count.toLocaleString("en-US")} headlines`);
  }
  if (ranked.length >= 2) {
    const lo = ranked[ranked.length - 1];
    const hi = ranked[0];
    lines.push(
      `- Past year (${longDate(addDays(through, -LEAD_RANGE_DAYS))} to ${longDate(through)}): most critical outlet ${lo.source} (${formatScore(lo.mean)}, ${lo.count.toLocaleString("en-US")} headlines); most positive ${hi.source} (${formatScore(hi.mean)}, ${hi.count.toLocaleString("en-US")} headlines)`
    );
  }
  lines.push(`- Dated findings, recomputed daily: ${SITE_URL}/findings`);
  lines.push("", "Means are headline-weighted on the −1 to +1 scale. When quoting a value, give the date it refers to.", "");
  return lines;
}

export async function GET() {
  const dailyScores = await fetchDailyScores();
  const firstDate = dailyScores[0]?.date;
  // Year pages exist once a year has a complete day (same rule as the sitemap).
  const through = lastCompleteDay(dailyScores, utcToday())?.date ?? "";
  const years = [...new Set(dailyScores.filter((d) => d.date <= through).map((d) => d.date.slice(0, 4)))];
  const notes = publishedNotes();

  const body = [
    "# AI Sentiment Index",
    "",
    `> A daily index of how ${ACTIVE_SOURCE_COUNT} major news outlets cover AI. Several times a day, AI-related headlines from ${SOURCES.join(", ")} are scored by ${SCORER_NAME} for their stance toward AI on a scale from -1.0 (anti-AI) to +1.0 (pro-AI). A day's index value is the mean across that day's headlines.${firstDate ? ` Data starts ${longDate(firstDate)}.` : ""}`,
    "",
    `Collection eras: headlines dated ${firstDate ? longDate(firstDate) : "January 1, 2025"} to ${longDate(LAST_BACKFILL_DAY)} were collected after the fact from a news-search API (NewsAPI.ai); live collection from each outlet's RSS feed (its technology section where it has one) began ${longDate(RSS_INGEST_START)} and is the only source from the day after the backfill ends. The two methods select stories differently, so comparisons across the switch mix method with time; see ${SITE_URL}/methodology#collection-eras.`,
    "",
    `The score measures stance toward AI, not the tone of the words: "Anthropic Wins Court Order Pausing Ban" scores positive. Scores within ±0.05 count as neutral. The daily mean is headline-weighted, so outlets that publish more move the index more; the year and findings pages also give day-averaged and equal-weight-by-outlet figures.`,
    "",
    ...currentState(dailyScores),
    "## Pages",
    "",
    `- [Dashboard](${SITE_URL}/): the live index, chart and recent headlines`,
    `- [Findings](${SITE_URL}/findings): the headline numbers as dated statements, plus common questions`,
    `- [Leaderboard](${SITE_URL}/leaderboard): outlets ranked from most positive to most critical toward AI`,
    ...years.map((y) => `- [${y} in review](${SITE_URL}/year/${y}): the year's numbers, outlet by outlet, with method checks`),
    `- [Monthly recaps](${SITE_URL}/monthly): one page per month, each linking to a page per day at /day/YYYY-MM-DD`,
    ...(notes.length > 0
      ? [
          `- [Weekly notes](${SITE_URL}/weekly): one note per week (Monday to Sunday, UTC) on what the coverage contained, at /weekly/YYYY-Www. Drafted by Claude from that week's data and checked by an automatic review, with every story tied to a scored headline. Latest: ${notes[0].label} (${SITE_URL}/weekly/${notes[0].week})`,
        ]
      : []),
    `- [Neuralese](${SITE_URL}/neuralese): what the word means, drafted by Claude with numbered sources, and a dated snapshot of where things stood (last revised ${longDate(CURATED.reviewed)}), plus a weekly tracker of the headlines the index collects from its outlets on whether people can read how AI models reason (through ${longDate(TRACKER.through)})`,
    `- [Methodology](${SITE_URL}/methodology): scoring approach, model choice, pipeline, collection eras, weighting, limitations`,
    `- [Data & API](${SITE_URL}/data): endpoint documentation, fields, license`,
    `- [MCP server](${SITE_URL}/mcp-docs): connect Claude or any MCP client to ${SITE_URL}/mcp (Streamable HTTP, read-only, no sign-in) for the index, outlet rankings and scored headlines`,
    `- [About](${SITE_URL}/about): who runs it, independence, changelog`,
    "",
    "## Data (free, no key, MIT license)",
    "",
    `- [Latest reading (JSON)](${SITE_URL}/api/v1/latest)`,
    `- [Full daily series (JSON)](${SITE_URL}/api/v1/daily)`,
    `- [Full daily series (CSV)](${SITE_URL}/api/v1/daily.csv)`,
    `- [Outlet rankings (JSON)](${SITE_URL}/api/v1/outlets)`,
    `- [RSS feed of daily readings](${SITE_URL}/feed.xml)`,
    "- [Every scored headline (CSV/JSON, weekly export)](https://github.com/bradshroyer/aisentimentindex/tree/main/data/export)",
    "",
    "## Citing",
    "",
    "AI Sentiment Index (sentimentindex.ai), by Veteran Design (veterandesign.com). When quoting a value, include the date it refers to.",
    "",
  ].join("\n");

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=21600, stale-while-revalidate=86400",
    },
  });
}
