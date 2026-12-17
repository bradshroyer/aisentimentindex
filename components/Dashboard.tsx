"use client";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import type { Headline, DailyScore } from "@/lib/types";
import { SOURCES, TIME_RANGES } from "@/lib/types";
import { fetchHeadlinesRange } from "@/lib/clientData";
import { trailingAverage } from "@/lib/home";
import { formatScore, shortDate, toneClass } from "@/lib/format";
import {
  getGranularity,
  addDays,
  bucketKey,
  bucketEnd,
  bucketCenter,
  bucketChartData,
  buildBucket,
  prevBucketKey,
  type ChartDayPoint,
} from "@/lib/bucketing";
import { FilterBar } from "./FilterBar";
import { SentimentChart } from "./SentimentChart";
import { DayDetail } from "./DayDetail";
import { HeadlinesTable } from "./HeadlinesTable";
import { MethodologyFooter } from "./MethodologyFooter";

interface DashboardProps {
  dailyScores: DailyScore[];
  initialHeadlines: Headline[];
  /** Start of the server-rendered headlines window (YYYY-MM-DD). */
  initialSince: string;
  /**
   * UTC date (YYYY-MM-DD) when the server rendered the page. Passed in rather
   * than read from the clock here so the first client render matches the
   * server HTML. Rows dated on or after it are still being collected.
   */
  todayUtc: string;
  /** Server-rendered block shown above the headlines (components/RecentDays). */
  summary?: React.ReactNode;
}

/** "Dec 15: +0.07 across 67 headlines" */
function Reading({ stat, soFar = false }: { stat: { date: string; mean: number; count: number }; soFar?: boolean }) {
  return (
    <>
      {shortDate(stat.date)}
      {soFar && " so far"}:{" "}
      <span className={`tabular-nums ${toneClass(stat.mean)}`}>{formatScore(stat.mean)}</span> across{" "}
      {stat.count.toLocaleString("en-US")} headline{stat.count === 1 ? "" : "s"}
      {soFar && ", still being collected"}
    </>
  );
}

export function Dashboard({ dailyScores, initialHeadlines, initialSince, todayUtc, summary }: DashboardProps) {
  // Deep-link params (?source/?range/?date) are applied in an effect below
  // rather than via useSearchParams() — reading search params during the
  // first render opts the whole page out of static rendering, leaving
  // crawlers the loading skeleton instead of the dashboard.
  const [selectedSource, setSelectedSource] = useState<string>("All");
  const [selectedRange, setSelectedRange] = useState<number>(30);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [urlApplied, setUrlApplied] = useState(false);

  // The server ships only the default window of headlines; older slices are
  // fetched on demand and merged here as the user widens the view.
  const [headlines, setHeadlines] = useState<Headline[]>(initialHeadlines);
  const [loadedSince, setLoadedSince] = useState(initialSince);
  const fetchInFlight = useRef(false);
  const chartRef = useRef<HTMLElement>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- one-time sync FROM an
     external system (the URL) after hydration. The cascading render is the
     point: SSR ships the default view, deep links re-render to the linked
     one. Reading the URL during the first render would either bail out of
     static rendering (useSearchParams) or mismatch the server HTML. */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const src = params.get("source");
    if (src && (SOURCES as readonly string[]).includes(src)) setSelectedSource(src);
    const r = params.get("range");
    const days = r ? parseInt(r, 10) : NaN;
    if (TIME_RANGES.some((t) => t.days === days)) setSelectedRange(days);
    // Validate strictly: a malformed date would flow into the window math
    // below as an Invalid Date, where toISOString() throws mid-render.
    const date = params.get("date");
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date + "T12:00:00Z"))) {
      setSelectedDate(date);
    }
    setUrlApplied(true);
    // A shared view is about the chart, which sits below the page's opening.
    if (src || r || date) chartRef.current?.scrollIntoView();
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Sync state to URL. Skipped until deep-link params have been applied so
  // the first run doesn't wipe them.
  useEffect(() => {
    if (!urlApplied) return;
    const params = new URLSearchParams();
    if (selectedSource !== "All") params.set("source", selectedSource);
    if (selectedRange !== 30) params.set("range", String(selectedRange));
    if (selectedDate) params.set("date", selectedDate);
    const qs = params.toString();
    const url = qs ? `?${qs}` : "/";
    // Not router.replace(): that refetches this page from the server on every
    // click, and its scroll handling would undo the jump to the chart above.
    window.history.replaceState(null, "", url);
  }, [urlApplied, selectedSource, selectedRange, selectedDate]);

  // A click on a home link while already here means "back to the default view".
  // Next treats it as no navigation, so without this the filters would stay.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (!(e.target instanceof Element) || !e.target.closest('a[href="/"]')) return;
      e.preventDefault();
      setSelectedSource("All");
      setSelectedRange(30);
      setSelectedDate(null);
      window.scrollTo(0, 0);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  const granularity = useMemo(() => getGranularity(selectedRange), [selectedRange]);

  // Earliest day the current view needs headlines for. Mirrors the window
  // math in filteredDailyScores, extended to cover the selected bucket's
  // predecessor (DayDetail compares against the previous bucket).
  const neededSince = useMemo(() => {
    const firstDate = dailyScores[0]?.date;
    const lastDate = dailyScores[dailyScores.length - 1]?.date;
    if (!firstDate || !lastDate) return null;
    let needed: string;
    if (selectedRange === 0) {
      needed = firstDate;
    } else {
      let windowEnd = lastDate;
      if (selectedDate) {
        const bEnd = bucketEnd(selectedDate, granularity);
        const endStr = addDays(bEnd, Math.floor(selectedRange / 2));
        if (endStr < lastDate) windowEnd = endStr;
      }
      needed = addDays(windowEnd, -selectedRange);
    }
    if (selectedDate) {
      const prevStart = prevBucketKey(selectedDate, granularity);
      if (prevStart < needed) needed = prevStart;
    }
    return needed < firstDate ? firstDate : needed;
  }, [dailyScores, selectedRange, selectedDate, granularity]);

  // A gap between what the view needs and what's been loaded means older
  // headlines are on their way (or about to be requested).
  const loadingOlder = urlApplied && neededSince !== null && neededSince < loadedSince;

  // Pull older headlines when the view reaches past what's loaded. One fetch
  // in flight at a time; each page merges as it arrives (dedupe by id, so
  // overlapping slices are harmless). No cancellation: a fetched slice is
  // valid data no matter how the view has changed meanwhile, and discarding
  // it on a dep change used to strand the loader — the skipped re-run never
  // fired again because settling updated no state. loadedSince now always
  // advances in finally, which re-runs the effect to cover any remaining gap.
  useEffect(() => {
    if (!urlApplied || !neededSince) return;
    if (neededSince >= loadedSince || fetchInFlight.current) return;
    fetchInFlight.current = true;
    const mergeOlder = (older: Headline[]) => {
      setHeadlines((prev) => {
        const seen = new Set(prev.map((h) => h.id));
        const fresh = older.filter((h) => !seen.has(h.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    };
    fetchHeadlinesRange(neededSince, loadedSince, mergeOlder)
      .catch((err) => {
        // Pages received before the failure are already merged. Marking the
        // slice loaded below means an empty stretch beats a perpetual
        // "Loading…" state, and a reload retries cleanly.
        console.error("Failed to fetch older headlines", err);
      })
      .finally(() => {
        fetchInFlight.current = false;
        setLoadedSince((prev) => (neededSince < prev ? neededSince : prev));
      });
  }, [urlApplied, neededSince, loadedSince]);

  // Filter daily scores by time range. When a bucket is selected, center the
  // visible window on the selection so narrowing/widening the range keeps the
  // focus on-chart. Otherwise, anchor the window at the latest date.
  const filteredDailyScores = useMemo(() => {
    if (selectedRange === 0) return dailyScores;
    const lastDate = dailyScores[dailyScores.length - 1]?.date;
    if (!lastDate) return dailyScores;
    let windowEnd = lastDate;
    if (selectedDate) {
      const bEnd = bucketEnd(selectedDate, granularity);
      const endStr = addDays(bEnd, Math.floor(selectedRange / 2));
      if (endStr < lastDate) windowEnd = endStr;
    }
    const cutoffStr = addDays(windowEnd, -selectedRange);
    return dailyScores.filter((d) => d.date >= cutoffStr && d.date <= windowEnd);
  }, [dailyScores, selectedRange, selectedDate, granularity]);

  // Per-day points (pre-bucketing), respecting source filter
  const dayPoints = useMemo<ChartDayPoint[]>(() => {
    return filteredDailyScores.map((d) => {
      if (selectedSource === "All") {
        return { date: d.date, mean: d.mean, count: d.count, pos: d.pos, neg: d.neg, neu: d.neu };
      }
      const src = d.by_source[selectedSource];
      if (!src) return null;
      const dayHeadlines = headlines.filter((h) => h.source === selectedSource && h.date === d.date);
      const pos = dayHeadlines.filter((h) => h.score > 0.05).length;
      const neg = dayHeadlines.filter((h) => h.score < -0.05).length;
      const neu = dayHeadlines.length - pos - neg;
      return { date: d.date, mean: src.mean, count: src.count, pos, neg, neu };
    }).filter(Boolean) as ChartDayPoint[];
  }, [filteredDailyScores, selectedSource, headlines]);

  // Bucketed chart data (day/week/month)
  const chartData = useMemo(
    () => bucketChartData(dayPoints, granularity),
    [dayPoints, granularity]
  );

  // Clear selectedDate if its bucket is no longer in chartData.
  // Done during render (not in an effect) so URL-sync picks it up in the same render.
  if (selectedDate && chartData.length > 0 && !chartData.some((d) => d.date === selectedDate)) {
    setSelectedDate(null);
  }

  // 7-day average behind each visible day (only meaningful at day granularity).
  // Read from the full series, not the visible points, so the left edge of the
  // chart is a real 7-day average too.
  const movingAverage = useMemo(
    () =>
      granularity === "day"
        ? trailingAverage(dailyScores, chartData.map((d) => d.date), selectedSource, todayUtc)
        : [],
    [dailyScores, chartData, granularity, selectedSource, todayUtc]
  );

  // Bucket currently selected
  const selectedBucket = useMemo(() => {
    if (!selectedDate) return null;
    return buildBucket(dailyScores, headlines, granularity, selectedSource, selectedDate);
  }, [dailyScores, headlines, granularity, selectedSource, selectedDate]);

  const selectedPrevBucket = useMemo(() => {
    if (!selectedDate) return null;
    const prevKey = prevBucketKey(selectedDate, granularity);
    // For prev bucket delta, always use "All" sources if selected is "All"; otherwise match.
    return buildBucket(dailyScores, headlines, granularity, selectedSource, prevKey);
  }, [dailyScores, headlines, granularity, selectedSource, selectedDate]);

  // Headlines in the selected bucket's date range
  const selectedBucketHeadlines = useMemo(() => {
    if (!selectedBucket) return [];
    const { start, end } = selectedBucket;
    let filtered = headlines.filter((h) => h.date >= start && h.date <= end);
    if (selectedSource !== "All") filtered = filtered.filter((h) => h.source === selectedSource);
    return filtered;
  }, [headlines, selectedBucket, selectedSource]);

  // Filter headlines for the main table
  const filteredHeadlines = useMemo(() => {
    let filtered = headlines;
    if (selectedSource !== "All") {
      filtered = filtered.filter((h) => h.source === selectedSource);
    }
    if (selectedBucket) {
      const { start, end } = selectedBucket;
      filtered = filtered.filter((h) => h.date >= start && h.date <= end);
      filtered = [...filtered].sort(
        (a, b) => Math.abs(b.score) - Math.abs(a.score)
      );
    }
    return filtered;
  }, [headlines, selectedSource, selectedBucket]);

  const handleDateSelect = useCallback(
    (date: string | null) => {
      setSelectedDate(date);
    },
    []
  );

  const handleSourceChange = useCallback((source: string) => {
    setSelectedSource(source);
  }, []);

  const handleRangeChange = useCallback(
    (days: number) => {
      const oldG = getGranularity(selectedRange);
      const newG = getGranularity(days);
      setSelectedRange(days);
      // Remap the selected bucket to the new granularity using its center day.
      // The visible window re-anchors around the selection (see filteredDailyScores),
      // so no clamp-to-edge logic is needed.
      if (selectedDate && oldG !== newG) {
        const representative = bucketCenter(selectedDate, oldG);
        const newKey = bucketKey(representative, newG);
        if (newKey !== selectedDate) setSelectedDate(newKey);
      }
    },
    [selectedDate, selectedRange]
  );

  const totalHeadlines = dailyScores.reduce((sum, d) => sum + d.count, 0);
  const daysTracked = dailyScores.length;

  // The latest reading: the most recent *complete* UTC day with data for the
  // selected source, from all-time scores (not the visible window). The day in
  // progress starts each morning with a handful of headlines, so it is shown
  // separately as "so far". Plain computation: the React Compiler memoizes it,
  // and wrapping the early-return loop in useMemo defeats its analysis.
  let latestStat: { date: string; mean: number; count: number } | null = null;
  let partialStat: { date: string; mean: number; count: number } | null = null;
  for (let i = dailyScores.length - 1; i >= 0; i--) {
    const d = dailyScores[i];
    const stats = selectedSource === "All" ? d : d.by_source[selectedSource];
    if (!stats) continue;
    const stat = { date: d.date, mean: stats.mean, count: stats.count };
    if (d.date >= todayUtc) {
      if (!partialStat) partialStat = stat;
      continue;
    }
    latestStat = stat;
    break;
  }
  return (
    <div className="space-y-4">
      <section ref={chartRef} aria-labelledby="over-time" className="space-y-4 scroll-mt-6">
        <div>
          <h2 id="over-time" className="font-serif text-2xl tracking-tight">
            Over time
          </h2>
          {/* Dated rather than called "today": the page is ISR-cached, so the
              viewer's today may already be later. */}
          <p className="mt-1 text-sm text-text-secondary">
            {selectedSource !== "All" && <>{selectedSource}. </>}
            {latestStat && <Reading stat={latestStat} />}
            {latestStat && partialStat && ". "}
            {partialStat && <Reading stat={partialStat} soFar />}
            {(latestStat || partialStat) && "."}
          </p>
        </div>
        <div className="relative z-20">
          <FilterBar
            sources={[...SOURCES]}
            selectedSource={selectedSource}
            onSourceChange={handleSourceChange}
            ranges={[...TIME_RANGES]}
            selectedRange={selectedRange}
            onRangeChange={handleRangeChange}
          />
        </div>
        <SentimentChart
          data={chartData}
          movingAverage={movingAverage}
          granularity={granularity}
          selectedDate={selectedDate}
          onDateSelect={handleDateSelect}
          oneOutlet={selectedSource !== "All"}
          latestInProgress={(dailyScores[dailyScores.length - 1]?.date ?? "") >= todayUtc}
        />
      </section>

      {selectedBucket && (
        <DayDetail
          bucket={selectedBucket}
          prevBucket={selectedPrevBucket}
          headlines={selectedBucketHeadlines}
          onClose={() => setSelectedDate(null)}
        />
      )}

      {summary}

      <div>
        <HeadlinesTable
          headlines={filteredHeadlines}
          selectedDate={selectedDate}
          selectedLabel={selectedBucket?.longLabel ?? null}
          onClearDate={() => setSelectedDate(null)}
          loading={loadingOlder}
        />
      </div>

      <MethodologyFooter
        totalHeadlines={totalHeadlines}
        daysTracked={daysTracked}
        firstDate={dailyScores[0]?.date ?? ""}
        lastDate={dailyScores[dailyScores.length - 1]?.date ?? ""}
      />
    </div>
  );
}
