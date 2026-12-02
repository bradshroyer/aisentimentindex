"use client";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import type { Headline, DailyScore } from "@/lib/types";
import { SOURCES, TIME_RANGES } from "@/lib/types";
import { fetchHeadlinesRange } from "@/lib/clientData";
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
  /** Server-rendered block shown above the headlines (components/ThisWeek). */
  summary?: React.ReactNode;
}

export function Dashboard({ dailyScores, initialHeadlines, initialSince, todayUtc, summary }: DashboardProps) {
  const router = useRouter();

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
    router.replace(url, { scroll: false });
  }, [urlApplied, selectedSource, selectedRange, selectedDate, router]);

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

  // 7-day moving average (only meaningful at day granularity)
  const movingAverage = useMemo(() => {
    if (granularity !== "day") return [];
    return chartData.map((_, i) => {
      const window = chartData.slice(Math.max(0, i - 6), i + 1);
      return window.reduce((sum, d) => sum + d.mean, 0) / window.length;
    });
  }, [chartData, granularity]);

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

  // The index's headline value: the most recent *complete* UTC day with data
  // for the selected source, from all-time scores (not the visible window).
  // The day in progress starts each morning with a handful of headlines, so
  // it is shown separately as "so far" rather than as the index value.
  // Plain computation — the React Compiler memoizes it, and wrapping the
  // early-return loop in useMemo defeats its analysis.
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
  // Only the day in progress has data so far: show it as the value rather
  // than nothing, still labeled as partial.
  const heroIsPartial = latestStat === null && partialStat !== null;
  const heroStat = latestStat ?? partialStat;

  // Range-aware trend headline. Adapts comparison window + framing to the selected range.
  const trendData = useMemo(() => {
    // Complete days only: a partial day would make the comparison move with
    // the time of day rather than with the coverage.
    const data = filteredDailyScores.filter((d) => d.date < todayUtc);
    if (data.length < 2) return null;

    let recentWindow: DailyScore[];
    let priorWindow: DailyScore[];
    let framing: string;
    let magnitudeFmt: (delta: number) => string;
    let flatThreshold: number;
    let moverThreshold: number;

    if (selectedRange === 7) {
      // Day-over-day
      recentWindow = [data[data.length - 1]];
      priorWindow = [data[data.length - 2]];
      framing = "day-over-day";
      magnitudeFmt = (d) => Math.abs(d).toFixed(2);
      flatThreshold = 0.02;
      moverThreshold = 0.1; // single day per-source is noisy
    } else if (selectedRange === 30) {
      // Week-over-week. Delta in index points, like every other range — a
      // "%" here would misread as percent change, which is undefined for a
      // signed index that crosses zero.
      if (data.length < 8) return null;
      recentWindow = data.slice(-7);
      priorWindow = data.slice(-14, -7);
      framing = "week-over-week";
      magnitudeFmt = (d) => Math.abs(d).toFixed(2);
      flatThreshold = 0.01;
      moverThreshold = 0.03;
    } else if (selectedRange === 90 || selectedRange === 180) {
      // Month-over-month
      if (data.length < 31) return null;
      recentWindow = data.slice(-30);
      priorWindow = data.slice(-60, -30);
      if (priorWindow.length < 15) return null;
      framing = "month-over-month";
      magnitudeFmt = (d) => Math.abs(d).toFixed(2);
      flatThreshold = 0.02;
      moverThreshold = 0.05;
    } else {
      // 1Y / All: first 30d vs last 30d of the visible window
      if (data.length < 60) return null;
      recentWindow = data.slice(-30);
      priorWindow = data.slice(0, 30);
      const months = Math.max(1, Math.round(data.length / 30));
      framing = selectedRange === 365 ? "over 12 months" : `over ${months} months`;
      magnitudeFmt = (d) => Math.abs(d).toFixed(2);
      flatThreshold = 0.02;
      moverThreshold = 0.08;
    }

    const getMean = (d: DailyScore): number | undefined =>
      selectedSource === "All" ? d.mean : d.by_source[selectedSource]?.mean;

    const recentVals = recentWindow
      .map(getMean)
      .filter((v): v is number => v !== undefined);
    const priorVals = priorWindow
      .map(getMean)
      .filter((v): v is number => v !== undefined);
    if (recentVals.length === 0 || priorVals.length === 0) return null;

    const recentMean = recentVals.reduce((s, v) => s + v, 0) / recentVals.length;
    const priorMean = priorVals.reduce((s, v) => s + v, 0) / priorVals.length;
    const delta = recentMean - priorMean;

    const direction =
      delta > flatThreshold ? "up" : delta < -flatThreshold ? "down" : "flat";

    // Biggest source mover — only meaningful for the overall view, and only
    // when there is a move to lead. Each outlet is averaged over the days it
    // actually published in each window (a missing day is no data, not a
    // score of 0), and it must have moved the same way as the index.
    let biggestMover: string | null = null;
    if (selectedSource === "All" && direction !== "flat") {
      const avgFor = (window: DailyScore[], src: string): number | null => {
        let sum = 0;
        let n = 0;
        for (const d of window) {
          const m = d.by_source[src]?.mean;
          if (m !== undefined) {
            sum += m;
            n++;
          }
        }
        // An outlet seen on only a few days of a window is noise, not a
        // leader: require it on at least a third of that window's days.
        return n > 0 && n >= Math.ceil(window.length / 3) ? sum / n : null;
      };
      let biggestShift = 0;
      const allSources = new Set<string>();
      recentWindow.forEach((d) =>
        Object.keys(d.by_source).forEach((s) => allSources.add(s))
      );
      for (const src of allSources) {
        const rAvg = avgFor(recentWindow, src);
        const pAvg = avgFor(priorWindow, src);
        if (rAvg === null || pAvg === null) continue;
        const shift = rAvg - pAvg;
        if (Math.sign(shift) !== Math.sign(delta)) continue;
        if (Math.abs(shift) > biggestShift) {
          biggestShift = Math.abs(shift);
          biggestMover = src;
        }
      }
      if (biggestShift < moverThreshold) biggestMover = null;
    }

    return {
      direction,
      magnitude: magnitudeFmt(delta),
      framing,
      biggestMover,
      source: selectedSource === "All" ? null : selectedSource,
    };
  }, [filteredDailyScores, selectedRange, selectedSource, todayUtc]);

  return (
    <div className="space-y-4">
      <div className="animate-in delay-1 relative z-20">
        <FilterBar
          sources={[...SOURCES]}
          selectedSource={selectedSource}
          onSourceChange={handleSourceChange}
          ranges={[...TIME_RANGES]}
          selectedRange={selectedRange}
          onRangeChange={handleRangeChange}
        />
      </div>

      {heroStat && (
        <div className="animate-in delay-1 space-y-1 border-l-2 border-accent/30 pl-3 -mt-1">
          {/* Number + label share a baseline so they read as one phrase */}
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span
              className={`font-serif text-3xl sm:text-4xl tracking-tight ${
                heroStat.mean > 0.05
                  ? "text-positive"
                  : heroStat.mean < -0.05
                    ? "text-negative"
                    : "text-neutral"
              }`}
            >
              {heroStat.mean < 0 ? "−" : "+"}
              {Math.abs(heroStat.mean).toFixed(2)}
            </span>
            <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary">
              {heroIsPartial ? "So far" : "Last full day"}
              {selectedSource === "All" ? "" : ` · ${selectedSource}`}
              {" "}&middot;{" "}
              {shortDate(heroStat.date)}
              {" "}&middot;{" "}
              {heroStat.count.toLocaleString("en-US")} headline{heroStat.count === 1 ? "" : "s"}
            </span>
          </p>
          {/* The day in progress, dated rather than called "today": the page
              is ISR-cached, so the viewer's today may already be later. */}
          {partialStat && !heroIsPartial && (
            <p className="text-xs font-mono text-text-secondary">
              {shortDate(partialStat.date)} so far:{" "}
              <span className={`font-medium ${toneClass(partialStat.mean)}`}>
                {formatScore(partialStat.mean)}
              </span>{" "}
              ({partialStat.count.toLocaleString("en-US")} headline
              {partialStat.count === 1 ? "" : "s"}, still being collected)
            </p>
          )}
          {trendData && (
            <p className="text-xs font-mono text-text-secondary">
              {trendData.source ? `${trendData.source} sentiment` : "Sentiment"}{" "}
              {trendData.direction === "up" ? (
                <span className="text-positive font-medium">up {trendData.magnitude}</span>
              ) : trendData.direction === "down" ? (
                <span className="text-negative font-medium">down {trendData.magnitude}</span>
              ) : (
                <span className="text-neutral font-medium">unchanged</span>
              )}
              {" "}{trendData.framing}
              {trendData.biggestMover && <>, led by {trendData.biggestMover}</>}
            </p>
          )}
        </div>
      )}

      <div className="animate-in delay-2">
        <SentimentChart
          data={chartData}
          movingAverage={movingAverage}
          granularity={granularity}
          selectedDate={selectedDate}
          onDateSelect={handleDateSelect}
          latestInProgress={(dailyScores[dailyScores.length - 1]?.date ?? "") >= todayUtc}
        />
      </div>

      {selectedBucket && (
        <DayDetail
          bucket={selectedBucket}
          prevBucket={selectedPrevBucket}
          headlines={selectedBucketHeadlines}
          onClose={() => setSelectedDate(null)}
        />
      )}

      {summary}

      <div className="animate-in delay-4">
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
