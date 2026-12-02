import { ImageResponse } from "next/og";
import { OG_SIZE } from "@/lib/og";
import { SITE_HOST } from "@/lib/site";
import { formatScore, shortDate } from "@/lib/format";
import { SOURCES, type DailyScore, type SourceStats } from "@/lib/types";
import { LEAD_RANGE_DAYS, computeLeaderboard, windowBounds, type LeaderboardRow } from "@/lib/leaderboard";
import RootImage from "@/app/opengraph-image";

export const runtime = "edge";
export const alt = "AI Sentiment Index — news outlets ranked by sentiment toward AI over the past year";
export const size = OG_SIZE;
export const contentType = "image/png";

// Share card for /leaderboard: the three most critical and three most
// positive outlets over the past year — the same rows, from the same
// function, as the page's table. Plain REST fetch (edge-safe, no supabase-js);
// falls back to the site card on any failure, never a broken image.

/** Newest ~400 daily_scores rows, oldest first; null on any failure. */
async function fetchRecentDays(): Promise<DailyScore[] | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/daily_scores?select=date,mean,count,pos,neg,neu,by_source&order=date.desc&limit=${LEAD_RANGE_DAYS + 35}`,
      {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
        signal: AbortSignal.timeout(4000),
        next: { revalidate: 21600 },
      }
    );
    if (!res.ok) return null;
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) return null;
    const active = new Set(SOURCES);
    const days: DailyScore[] = [];
    for (const r of rows) {
      if (typeof r !== "object" || r === null || typeof r.date !== "string") continue;
      const raw = (r.by_source ?? {}) as Record<string, SourceStats>;
      // Same filter as lib/data.ts: retired outlets never appear on the site.
      const by_source = Object.fromEntries(
        Object.entries(raw).filter(
          ([name, s]) => active.has(name) && Number.isFinite(s?.mean) && Number.isFinite(s?.count)
        )
      );
      days.push({
        date: r.date,
        mean: r.mean,
        count: r.count,
        pos: r.pos,
        neg: r.neg,
        neu: r.neu,
        sources: Object.keys(by_source),
        by_source,
      });
    }
    return days.length > 0 ? days.reverse() : null;
  } catch {
    return null;
  }
}

function scoreColor(mean: number): string {
  if (mean > 0.05) return "#34D399";
  if (mean < -0.05) return "#FB7185";
  return "#A8A29E";
}

const LABEL = {
  fontSize: 20,
  color: "#78716C",
  fontFamily: "monospace",
  textTransform: "uppercase",
  letterSpacing: "0.1em",
} as const;

function Column({ title, rows, ranks }: { title: string; rows: LeaderboardRow[]; ranks: number[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", width: 500 }}>
      <div style={{ ...LABEL, marginBottom: 18 }}>{title}</div>
      {rows.map((r, i) => (
        <div
          key={r.source}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            padding: "11px 0",
            borderTop: "1px solid #292524",
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
            <span style={{ fontSize: 22, color: "#78716C", fontFamily: "monospace", width: 36 }}>
              {ranks[i]}
            </span>
            <span style={{ fontSize: 34 }}>{r.source}</span>
          </div>
          <span style={{ fontSize: 34, fontFamily: "monospace", color: scoreColor(r.mean) }}>
            {formatScore(r.mean)}
          </span>
        </div>
      ))}
    </div>
  );
}

export default async function Image() {
  const days = await fetchRecentDays();
  if (days) {
    const rows = computeLeaderboard(days, LEAD_RANGE_DAYS);
    const bounds = windowBounds(days, LEAD_RANGE_DAYS);
    if (rows.length >= 6 && bounds) {
      try {
        const total = rows.reduce((s, r) => s + r.count, 0);
        const critical = rows.slice(-3).reverse();
        const positive = rows.slice(0, 3);
        return new ImageResponse(
          (
            <div
              style={{
                width: "100%",
                height: "100%",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                padding: "72px 80px",
                background: "#0C0A09",
                color: "#F5F0EB",
                fontFamily: "Georgia, serif",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ width: 48, height: 4, background: "#F59E0B", borderRadius: 2, marginBottom: 24 }} />
                <div style={{ ...LABEL, display: "flex", gap: 12 }}>
                  <span>AI Sentiment Index</span>
                  <span style={{ color: "#F59E0B" }}>&middot;</span>
                  <span>Outlet rankings</span>
                </div>
                <div style={{ fontSize: 50, fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.02em", marginTop: 14 }}>
                  Which news outlets are most critical of AI?
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <Column title="Most critical" rows={critical} ranks={[rows.length, rows.length - 1, rows.length - 2]} />
                <Column title="Most positive" rows={positive} ranks={[1, 2, 3]} />
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
                <div style={{ ...LABEL, display: "flex", gap: 12 }}>
                  <span>Past year</span>
                  <span style={{ color: "#F59E0B" }}>&middot;</span>
                  <span>
                    {shortDate(bounds.since, true)} – {shortDate(bounds.until, true)}
                  </span>
                  <span style={{ color: "#F59E0B" }}>&middot;</span>
                  <span>{total.toLocaleString("en-US")} headlines</span>
                </div>
                <div style={{ fontSize: 20, color: "#78716C", fontFamily: "monospace" }}>{SITE_HOST}</div>
              </div>
            </div>
          ),
          { ...OG_SIZE }
        );
      } catch {
        // fall through to the site card
      }
    }
  }
  return RootImage();
}
