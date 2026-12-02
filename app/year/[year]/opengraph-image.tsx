import { OG_SIZE, fetchScoreRows, rollUp, scoreCardImage } from "@/lib/og";
import { formatScore } from "@/lib/format";
import RootImage from "@/app/opengraph-image";

export const runtime = "edge";
export const alt = "AI Sentiment Index — one year of media sentiment toward AI";
export const size = OG_SIZE;
export const contentType = "image/png";

// Share card for a year page: the year's headline-weighted mean through the
// last complete day, and the previous year's for comparison. Falls back to
// the site card on any failure.
export default async function Image({ params }: { params: Promise<{ year: string }> }) {
  const { year } = await params;
  if (/^\d{4}$/.test(year)) {
    // Same cut-off as the page: rows dated before today (UTC), so the day in
    // progress is left out.
    const today = new Date().toISOString().slice(0, 10);
    const prevYear = String(parseInt(year, 10) - 1);
    const [rows, prevRows] = await Promise.all([
      fetchScoreRows(`${year}-01-01`, `${year}-12-31`),
      fetchScoreRows(`${prevYear}-01-01`, `${prevYear}-12-31`),
    ]);
    const done = (rows ?? []).filter((r) => r.date < today);
    if (done.length > 0) {
      try {
        const partial = done[done.length - 1].date < `${year}-12-31`;
        // Same rule as the page: a previous year counts only if covered from January.
        const prev = prevRows && prevRows.length > 0 && prevRows[0].date <= `${prevYear}-01-31` ? rollUp(prevRows) : null;
        return scoreCardImage({
          eyebrow: partial ? "Year to date" : "Year in review",
          heading: partial ? `${year} so far` : year,
          note: prev ? `vs ${formatScore(prev.mean)} in ${prevYear}` : undefined,
          ...rollUp(done),
        });
      } catch {
        // fall through to the site card
      }
    }
  }
  return RootImage();
}
