import { monthEnd } from "./format";

// Which pages an ingest makes stale, and how long the rest may be kept.
//
// The archive is ~720 day pages and ~24 month pages, and almost none of them
// change once their day is over. Marking all of them stale four times a day
// had crawlers rebuilding the whole archive around the clock: ~1,700 day-page
// rebuilds a day, each one also reading all of `daily_scores` (Supabase's Disk
// IO warning, 2026-12-22). So /api/revalidate refreshes only what an ingest can
// change, and old pages wait out ARCHIVE_REVALIDATE_SECONDS.
//
// Pure date and path arithmetic, no Next or Supabase imports: tests/refresh.test.ts.

/** How long a settled day or month page is kept. `export const revalidate` on
 *  those pages must be the same number, written out (Next reads it statically). */
export const ARCHIVE_REVALIDATE_SECONDS = 604800; // 7 days

/** Pages this close to today also expire every 6h on their own, so a missed
 *  revalidate call delays them by hours, not a week. */
export const RECENT_DAYS = 14;

/** Days refreshed after every ingest whether or not a new headline landed. */
const ALWAYS_REFRESH_DAYS = 3;

/** update.yml tags rows up to 30 days old, which changes a month's topic table. */
const TAG_LOOKBACK_DAYS = 30;

/** Pages that show the whole series. None of them is per-day or per-month. */
export const SITE_PATHS = [
  "/",
  "/leaderboard",
  "/findings",
  "/monthly",
  "/data",
  "/methodology",
  "/about",
  "/opengraph-image",
  "/twitter-image",
  "/leaderboard/opengraph-image",
  "/leaderboard/twitter-image",
];

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * True when a page whose last day is `lastDay` can still change by itself:
 * recent, today, or in the future (a day or month that has no page yet).
 */
export function isRecent(lastDay: string, today: string): boolean {
  return lastDay >= addDays(today, -RECENT_DAYS);
}

export function isRecentMonth(month: string, today: string): boolean {
  return isRecent(monthEnd(month), today);
}

/**
 * The day and month pages to refresh after an ingest. `touched` holds the
 * dates of newly stored headlines; feeds sometimes deliver a story weeks after
 * its date, so these can be old. A day's neighbours show its reading (previous
 * and next links), and a month's page is compared on the one after it.
 */
export function archivePaths(touched: readonly string[], today: string): string[] {
  const changed = new Set(touched.filter((d) => d <= addDays(today, 1)));
  for (let i = 0; i < ALWAYS_REFRESH_DAYS; i++) changed.add(addDays(today, -i));

  const days = new Set<string>();
  const months = new Set<string>([addDays(today, -TAG_LOOKBACK_DAYS).slice(0, 7)]);
  for (const d of changed) {
    for (const near of [addDays(d, -1), d, addDays(d, 1)]) days.add(near);
    months.add(d.slice(0, 7));
  }
  for (const m of [...months]) months.add(addDays(monthEnd(m), 1).slice(0, 7));

  const pages = [
    ...[...days].filter((d) => d <= addDays(today, 1)).sort().map((d) => `/day/${d}`),
    ...[...months].filter((m) => m <= today.slice(0, 7)).sort().map((m) => `/monthly/${m}`),
  ];
  // Share cards are routes of their own, so refreshing the page misses them.
  return pages.flatMap((p) => [p, `${p}/opengraph-image`, `${p}/twitter-image`]);
}
