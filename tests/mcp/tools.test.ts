import { describe, expect, it } from "vitest";
import {
  ATTRIBUTION,
  HEADLINE_ATTRIBUTION,
  SEARCH_MAX_RESULTS,
  ToolInputError,
  getDailySeries,
  getDailySeriesOutput,
  getDay,
  getDayOutput,
  getLatest,
  getLatestOutput,
  getMethodology,
  getMethodologyOutput,
  getOutletRankings,
  getOutletRankingsOutput,
  searchHeadlinesOutput,
  searchHeadlinesTool,
  searchTerms,
} from "@/lib/mcp/tools";
import { LAST_COMPLETE, TODAY, fixtureSource } from "./fixtures";

describe("get_latest", () => {
  it("quotes the last complete day and flags today as in progress", async () => {
    const out = await getLatest(fixtureSource());
    expect(getLatestOutput.parse(out)).toBeTruthy();
    expect(out.as_of).toBe(LAST_COMPLETE);
    expect(out.last_complete_day.date).toBe(LAST_COMPLETE);
    expect(out.last_complete_day.url).toBe(`https://sentimentindex.ai/day/${LAST_COMPLETE}`);
    expect(out.today_in_progress?.date).toBe(TODAY);
    expect(out.last_7_days).toMatchObject({ from: "2026-12-09", to: LAST_COMPLETE, days_with_data: 7, headlines: 7 * 16 });
    expect(out.last_30_days.to).toBe(LAST_COMPLETE);
    expect(out.by_outlet.map((o) => o.outlet)).toEqual(["Bloomberg", "The Verge", "Wired"]);
    expect(out.attribution).toBe(ATTRIBUTION);
  });

  it("has no in-progress block once today has no row", async () => {
    const ds = fixtureSource({ today: () => "2026-12-17" });
    const out = await getLatest(ds);
    expect(out.as_of).toBe(TODAY);
    expect(out.today_in_progress).toBeNull();
  });

  it("says so when there is no complete day", async () => {
    const ds = fixtureSource({ dailyScores: async () => [] });
    await expect(getLatest(ds)).rejects.toBeInstanceOf(ToolInputError);
  });
});

describe("get_daily_series", () => {
  it("defaults to the 30 days ending on the newest day", async () => {
    const out = await getDailySeries(fixtureSource(), {});
    expect(getDailySeriesOutput.parse(out)).toBeTruthy();
    expect(out.start).toBe("2026-11-17");
    expect(out.end).toBe(TODAY);
    expect(out.days).toHaveLength(30);
    expect(out.days.at(-1)).toMatchObject({ date: TODAY, in_progress: true });
    // The range summary stops at the last complete day.
    expect(out.summary?.to).toBe(LAST_COMPLETE);
    expect(out.next_cursor).toBeNull();
  });

  it("filters to one outlet", async () => {
    const out = await getDailySeries(fixtureSource(), { start: "2026-12-01", end: "2026-12-05", outlet: "Wired" });
    expect(out.outlet).toBe("Wired");
    expect(out.days.every((d) => d.headlines === 2 && d.mean < 0)).toBe(true);
    expect(out.summary).toMatchObject({ headlines: 10, days_with_data: 5 });
  });

  it("pages ranges longer than 366 days", async () => {
    const ds = fixtureSource();
    const first = await getDailySeries(ds, { start: "2025-01-01", end: TODAY });
    expect(first.page).toEqual({ from: "2025-01-01", to: "2026-01-01" });
    expect(first.days.map((d) => d.date)).toEqual(["2025-01-01", "2025-01-02", "2025-01-03"]);
    expect(first.next_cursor).not.toBeNull();
    const second = await getDailySeries(ds, { start: "2025-01-01", end: TODAY, cursor: first.next_cursor! });
    expect(second.page.from).toBe("2026-01-02");
    expect(second.next_cursor).toBeNull();
    expect(second.days[0].date).toBe("2026-10-01");
  });

  it("rejects bad ranges and foreign cursors with readable errors", async () => {
    const ds = fixtureSource();
    await expect(getDailySeries(ds, { start: "2026-12-10", end: "2026-12-01" })).rejects.toThrow(/after end/);
    await expect(getDailySeries(ds, { start: "2020-01-01", end: "2020-02-01" })).rejects.toThrow(/covers 2025-01-01/);
    await expect(getDailySeries(ds, { cursor: "nonsense" })).rejects.toThrow(/Invalid cursor/);
    const day = await getDay(ds, { date: LAST_COMPLETE, limit: 5 });
    await expect(getDailySeries(ds, { cursor: day.next_cursor! })).rejects.toThrow(/Invalid cursor/);
  });
});

describe("get_outlet_rankings", () => {
  it("ranks every window through the last complete day", async () => {
    const out = await getOutletRankings(fixtureSource(), {});
    expect(getOutletRankingsOutput.parse(out)).toBeTruthy();
    expect(out.windows.map((w) => w.window)).toEqual(["last_30_days", "last_365_days", "all_time"]);
    for (const w of out.windows) {
      expect(w.to).toBe(LAST_COMPLETE);
      expect(w.outlets.map((o) => o.outlet)).toEqual(["Bloomberg", "The Verge", "Wired"]);
      expect(w.outlets[0].rank).toBe(1);
    }
    expect(out.windows[2].from).toBe("2025-01-01");
  });

  it("returns one window when asked", async () => {
    const out = await getOutletRankings(fixtureSource(), { window: "last_30_days" });
    expect(out.windows).toHaveLength(1);
    expect(out.windows[0].from).toBe("2026-11-15");
  });
});

describe("get_day", () => {
  it("returns the day's numbers and a page of headlines without summaries", async () => {
    const out = await getDay(fixtureSource(), { date: LAST_COMPLETE });
    expect(getDayOutput.parse(out)).toBeTruthy();
    expect(out.in_progress).toBe(false);
    expect(out.headlines).toHaveLength(20);
    expect(out.matching).toBe(30);
    expect(out.headlines[0]).toEqual({
      date: LAST_COMPLETE,
      title: "OpenAI ships model number 0",
      outlet: "Bloomberg",
      score: 0.6,
      reason: "Reason 0.",
      url: `https://example.com/${LAST_COMPLETE}/0`,
    });
    expect(JSON.stringify(out)).not.toContain("PUBLISHER SUMMARY");
    expect(out.attribution).toBe(HEADLINE_ATTRIBUTION);
    expect(out.url).toBe(`https://sentimentindex.ai/day/${LAST_COMPLETE}`);
  });

  it("pages, filters and sorts", async () => {
    const ds = fixtureSource();
    const p1 = await getDay(ds, { date: LAST_COMPLETE, limit: 25 });
    const p2 = await getDay(ds, { date: LAST_COMPLETE, limit: 25, cursor: p1.next_cursor! });
    expect(p2.headlines).toHaveLength(5);
    expect(p2.next_cursor).toBeNull();

    const wired = await getDay(ds, { date: LAST_COMPLETE, outlet: "Wired" });
    expect(wired.matching).toBe(10);
    expect(wired.headlines.every((h) => h.outlet === "Wired")).toBe(true);
    expect(wired.headlines_total).toBe(16); // day totals still cover every outlet

    const neg = await getDay(ds, { date: LAST_COMPLETE, sort: "most_negative", limit: 3 });
    const scores = neg.headlines.map((h) => h.score);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
  });

  it("flags the in-progress day and explains a missing one", async () => {
    const ds = fixtureSource();
    expect((await getDay(ds, { date: TODAY })).in_progress).toBe(true);
    await expect(getDay(ds, { date: "2024-06-01" })).rejects.toThrow(/No index reading for 2024-06-01/);
  });
});

describe("search_headlines", () => {
  it("splits and sanitises the query", () => {
    expect(searchTerms("OpenAI  model")).toEqual(["openai", "model"]);
    expect(searchTerms("100% a_b*c\\d")).toEqual(["100"]);
    expect(searchTerms("a b c d e f g h")).toEqual([]);
    expect(searchTerms("one two three four five six seven")).toHaveLength(6);
  });

  it("finds titles containing every word, newest first, with paging", async () => {
    const ds = fixtureSource();
    const out = await searchHeadlinesTool(ds, { query: "OpenAI model", limit: 25 });
    expect(searchHeadlinesOutput.parse(out)).toBeTruthy();
    expect(out.results).toHaveLength(25);
    expect(out.results.every((h) => h.title.startsWith("OpenAI"))).toBe(true);
    expect(out.next_cursor).not.toBeNull();
    expect(ds.searches[0]).toMatchObject({ terms: ["openai", "model"], offset: 0, limit: 25, source: null });
    expect(JSON.stringify(out)).not.toContain("PUBLISHER SUMMARY");

    const next = await searchHeadlinesTool(ds, { query: "OpenAI model", limit: 25, cursor: out.next_cursor! });
    expect(ds.searches[1].offset).toBe(25);
    expect(next.results[0].title).not.toBe(out.results[0].title);
  });

  it("stops paging at the result cap and says how to narrow", async () => {
    const ds = fixtureSource();
    let cursor: string | undefined;
    let pages = 0;
    let last;
    do {
      last = await searchHeadlinesTool(ds, { query: "ai", limit: 25, cursor });
      cursor = last.next_cursor ?? undefined;
      pages++;
    } while (cursor && pages < 20);
    expect(pages).toBe(SEARCH_MAX_RESULTS / 25);
    expect(last.note).toMatch(/shorter date ranges/);
  });

  it("gives the total and warns about the cap on the first page", async () => {
    const ds = fixtureSource();
    const first = await searchHeadlinesTool(ds, { query: "ai", limit: 25 });
    expect(first.matching).toBeGreaterThan(SEARCH_MAX_RESULTS);
    expect(first.note).toContain(`${first.matching} headlines match`);
    expect(first.note).toContain(`won't reach back to ${first.start}`);

    const small = await searchHeadlinesTool(ds, { query: "OpenAI model", limit: 25 });
    expect(small.matching).toBeLessThanOrEqual(SEARCH_MAX_RESULTS);
    expect(small.note).toBeNull();
  });

  it("explains empty and unusable queries", async () => {
    const ds = fixtureSource();
    const none = await searchHeadlinesTool(ds, { query: "zeppelin" });
    expect(none.results).toEqual([]);
    expect(none.note).toMatch(/Titles only/);
    await expect(searchHeadlinesTool(ds, { query: "% _" })).rejects.toThrow(/at least one word/);
  });
});

describe("get_methodology", () => {
  it("covers scale, model, weighting and collection eras", async () => {
    const out = await getMethodology(fixtureSource());
    expect(getMethodologyOutput.parse(out)).toBeTruthy();
    const topics = out.sections.map((s) => s.topic);
    expect(topics).toEqual(expect.arrayContaining(["What is measured", "Scoring model", "Weighting", "Collection eras", "Limitations"]));
    expect(out.sections.find((s) => s.topic === "Collection eras")?.text).toContain("2026-04-22");
    expect(out.outlets.length).toBeGreaterThan(10);
    // Claude read the ±0.05 band as a threshold for monthly means, and called
    // scoring consistency "unverified" (claude.ai test, 2026-12-17).
    expect(out.sections.find((s) => s.topic === "What is measured")?.text).toMatch(/not a threshold for daily, monthly or yearly means/);
    expect(out.sections.find((s) => s.topic === "Scoring model")?.text).toMatch(/whole history, back to \d{4}-\d{2}-\d{2}, was rescored/);
  });
});
