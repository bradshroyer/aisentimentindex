import type { MetadataRoute } from "next";
import { fetchDailyScores } from "@/lib/data";
import { summarizeMonths } from "@/lib/recaps";
import { SITE_URL } from "@/lib/site";
import { lastCompleteDay, utcToday } from "@/lib/api";
import { publishedNotes } from "@/lib/weekly";
import { lastModified as neuraleseModified } from "@/lib/neuralese";

const siteUrl = SITE_URL;

// Rebuilt on the ingest cadence so new day and month pages are listed as
// they appear.
export const revalidate = 21600;

/** Days with fewer headlines are noindexed (app/day/[date]) — keep them out. */
const MIN_HEADLINES_TO_LIST = 5;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const dailyScores = await fetchDailyScores();
  const months = summarizeMonths(dailyScores);
  const lastDate = dailyScores[dailyScores.length - 1]?.date;
  // Pages driven by the series change when the data does, not on every crawl.
  const dataModified = lastDate ? new Date(lastDate + "T12:00:00Z") : new Date();

  const core: MetadataRoute.Sitemap = [
    { url: siteUrl, lastModified: dataModified, changeFrequency: "daily", priority: 1 },
    { url: `${siteUrl}/leaderboard`, lastModified: dataModified, changeFrequency: "daily", priority: 0.8 },
    { url: `${siteUrl}/findings`, lastModified: dataModified, changeFrequency: "daily", priority: 0.8 },
    { url: `${siteUrl}/monthly`, lastModified: dataModified, changeFrequency: "daily", priority: 0.8 },
    // Built from data/neuralese/, not from daily_scores: the later of the explainer's
    // revision date and the tracker's last day, the same date as the page's dateModified.
    {
      url: `${siteUrl}/neuralese`,
      lastModified: new Date(neuraleseModified() + "T12:00:00Z"),
      changeFrequency: "weekly",
      priority: 0.7,
    },
    { url: `${siteUrl}/data`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${siteUrl}/mcp-docs`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${siteUrl}/methodology`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${siteUrl}/about`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${siteUrl}/privacy`, changeFrequency: "yearly", priority: 0.2 },
  ];

  // Year pages exist once a year has a complete day (app/year/[year]).
  const through = lastCompleteDay(dailyScores, utcToday())?.date;
  const years = through
    ? [...new Set(dailyScores.filter((d) => d.date <= through).map((d) => d.date.slice(0, 4)))].sort().reverse()
    : [];
  const yearPages: MetadataRoute.Sitemap = years.map((y) => {
    const done = `${y}-12-31` <= through!;
    return {
      url: `${siteUrl}/year/${y}`,
      lastModified: new Date((done ? `${y}-12-31` : through!) + "T12:00:00Z"),
      changeFrequency: done ? "yearly" : "daily",
      priority: done ? 0.7 : 0.8,
    };
  });

  const monthPages: MetadataRoute.Sitemap = [...months].reverse().map((m) => ({
    url: `${siteUrl}/monthly/${m.month}`,
    // A finished month stops changing on its last day.
    lastModified: new Date(m.days[m.days.length - 1].date + "T12:00:00Z"),
    changeFrequency: m.partial ? "daily" : "yearly",
    priority: m.partial ? 0.7 : 0.6,
  }));

  const dayPages: MetadataRoute.Sitemap = [...dailyScores]
    .reverse()
    .filter((d) => d.count >= MIN_HEADLINES_TO_LIST)
    .map((d) => ({
      url: `${siteUrl}/day/${d.date}`,
      lastModified: new Date(d.date + "T12:00:00Z"),
      changeFrequency: d.date === lastDate ? "daily" : "yearly",
      priority: 0.4,
    }));

  // Weekly notes: published ones only (lib/weekly.ts). A note doesn't change
  // once it is out, so it is dated by its publication.
  const notes = publishedNotes();
  const noteDate = (n: (typeof notes)[number]) => new Date((n.publishedOn ?? n.end) + "T12:00:00Z");
  const weeklyPages: MetadataRoute.Sitemap =
    notes.length > 0
      ? [
          { url: `${siteUrl}/weekly`, lastModified: noteDate(notes[0]), changeFrequency: "weekly", priority: 0.7 },
          ...notes.map((n) => ({
            url: `${siteUrl}/weekly/${n.week}`,
            lastModified: noteDate(n),
            changeFrequency: "yearly" as const,
            priority: 0.6,
          })),
        ]
      : [];

  return [...core, ...yearPages, ...monthPages, ...weeklyPages, ...dayPages];
}
