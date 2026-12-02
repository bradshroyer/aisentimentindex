import { fetchDailyScores } from "@/lib/data";
import { formatScore, longDate } from "@/lib/format";
import { dayContext, daySummary } from "@/lib/recaps";
import { SITE_URL } from "@/lib/site";
import { publishedNotes } from "@/lib/weekly";

// RSS feed of the index: one item per completed day, newest first, each
// linking to its /day page, plus the recent weekly notes (lib/weekly.ts). Static + ISR like the JSON API (lib/api.ts).
export const revalidate = 21600;

const ITEMS = 30;
/** Most recent weekly notes carried beside the daily items. */
const NOTE_ITEMS = 8;

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET() {
  const dailyScores = await fetchDailyScores();
  const today = new Date().toISOString().slice(0, 10);
  // The in-progress day is left out: feed readers cache items by guid, so an
  // entry published at 02:00 UTC would freeze a quarter-day's reading.
  const completed = dailyScores.filter((d) => d.date < today);
  const recent = completed.slice(-ITEMS).reverse();

  // Noon UTC keeps an item on its own calendar day in every timezone.
  const entries = recent.map((d) => {
    const ctx = dayContext(dailyScores, d.date)!;
    return {
      url: `${SITE_URL}/day/${d.date}`,
      title: `AI Sentiment Index: ${formatScore(d.mean)} on ${longDate(d.date)}`,
      description: daySummary(ctx, false).join(" "),
      date: new Date(d.date + "T12:00:00Z"),
    };
  });

  // Weekly notes written at the time, dated by publication. Notes written
  // long after their week (the 2026 backfill) stay out: a reader would get
  // months of them at once as new items.
  for (const n of publishedNotes()
    .filter((n) => n.publishedOn && !n.retrospectiveNote)
    .slice(0, NOTE_ITEMS)) {
    entries.push({
      url: `${SITE_URL}/weekly/${n.week}`,
      title: `Weekly note, ${n.label}: ${n.title}`,
      description: n.dek,
      date: new Date(n.publishedOn + "T12:00:00Z"),
    });
  }
  // Newest first; the sort is stable, so on a shared date the day comes first.
  entries.sort((a, b) => b.date.getTime() - a.date.getTime());

  const items = entries
    .map(
      (e) => `    <item>
      <title>${esc(e.title)}</title>
      <link>${e.url}</link>
      <guid isPermaLink="true">${e.url}</guid>
      <pubDate>${e.date.toUTCString()}</pubDate>
      <description>${esc(e.description)}</description>
    </item>`
    )
    .join("\n");

  const lastBuild = (entries[0]?.date ?? new Date()).toUTCString();

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>AI Sentiment Index</title>
    <link>${SITE_URL}</link>
    <atom:link href="${SITE_URL}/feed.xml" rel="self" type="application/rss+xml" />
    <description>A daily index of media sentiment toward AI: how positive or negative major news outlets are when they write about AI, from −1 to +1.</description>
    <language>en</language>
    <lastBuildDate>${lastBuild}</lastBuildDate>
${items}
  </channel>
</rss>
`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=21600, stale-while-revalidate=86400",
    },
  });
}
