import type { McpDataSource } from "@/lib/mcp/source";
import type { HeadlineSearch } from "@/lib/data";
import type { DailyScore, Headline } from "@/lib/types";
import { addDays } from "@/lib/bucketing";

// Deterministic fixture data for the MCP tests: a few backfill-era days in
// January 2025, then every day from 2026-10-01 to TODAY, where TODAY is the
// in-progress day.

export const TODAY = "2026-12-16";
export const LAST_COMPLETE = "2026-12-15";

const OUTLETS = ["Bloomberg", "The Verge", "Wired"] as const;

function day(date: string, i: number): DailyScore {
  // Outlet means differ and drift slightly so rankings and windows are stable.
  const by = {
    Bloomberg: { mean: 0.2 + (i % 5) * 0.01, count: 10 },
    "The Verge": { mean: 0.05 + (i % 3) * 0.01, count: 4 },
    Wired: { mean: -0.1 - (i % 4) * 0.01, count: 2 },
  };
  const count = by.Bloomberg.count + by["The Verge"].count + by.Wired.count;
  const mean =
    (by.Bloomberg.mean * by.Bloomberg.count + by["The Verge"].mean * by["The Verge"].count + by.Wired.mean * by.Wired.count) /
    count;
  return { date, mean, count, pos: 9, neu: 4, neg: 3, sources: [...OUTLETS], by_source: by };
}

export function makeDailyScores(): DailyScore[] {
  const rows: DailyScore[] = [];
  let i = 0;
  for (const d of ["2025-01-01", "2025-01-02", "2025-01-03"]) rows.push(day(d, i++));
  for (let d = "2026-10-01"; d <= TODAY; d = addDays(d, 1)) rows.push(day(d, i++));
  return rows;
}

export function makeHeadlines(date: string, n = 30): Headline[] {
  return Array.from({ length: n }, (_, k) => ({
    id: 1000 + k,
    title: k % 2 === 0 ? `OpenAI ships model number ${k}` : `Regulators probe AI chatbot ${k}`,
    summary: "PUBLISHER SUMMARY TEXT THAT MUST NEVER BE RETURNED",
    url: `https://example.com/${date}/${k}`,
    source: OUTLETS[k % 3],
    date,
    timestamp: `${date}T${String(23 - (k % 24)).padStart(2, "0")}:00:00Z`,
    score_raw: 0,
    score: Math.round((k % 2 === 0 ? 0.6 - k * 0.01 : -0.5 + k * 0.01) * 1000) / 1000,
    scored_by: "claude-opus-5-5",
    rationale: `Reason ${k}.`,
  }));
}

export interface FixtureSource extends McpDataSource {
  searches: HeadlineSearch[];
}

export function fixtureSource(overrides: Partial<McpDataSource> = {}): FixtureSource {
  const rows = makeDailyScores();
  const searches: HeadlineSearch[] = [];
  const all = rows.slice(-10).flatMap((d) => makeHeadlines(d.date, 30));
  return {
    searches,
    dailyScores: async () => rows,
    dayHeadlines: async (date) => (rows.some((r) => r.date === date) ? makeHeadlines(date) : []),
    search: async (s) => {
      searches.push(s);
      const matches = all.filter(
        (h) =>
          h.date >= s.since &&
          h.date <= s.until &&
          (s.source === null || h.source === s.source) &&
          s.terms.every((t) => h.title.toLowerCase().includes(t))
      );
      return { rows: matches.slice(s.offset, s.offset + s.limit + 1), total: matches.length };
    },
    today: () => TODAY,
    ...overrides,
  };
}
