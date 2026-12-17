"use client";

import { useMemo, useState, useEffect } from "react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  LineController,
  BarElement,
  BarController,
  Filler,
  Tooltip,
  Legend,
  type ChartOptions,
  type ChartData,
  type ChartType,
  type Plugin,
} from "chart.js";
import { Chart } from "react-chartjs-2";
import Link from "next/link";
import type { BucketPoint, Granularity } from "@/lib/bucketing";
import { bucketEnd, bucketLongLabel, prevBucketKey } from "@/lib/bucketing";
import { annotationsByBucket, type SpikeAnnotation } from "@/lib/annotations";
import { formatScore, shortDate } from "@/lib/format";

// ── Event markers ──
// Notable days (data/spike_annotations.json) get a small triangle on a rail
// above the plot. Deliberately quiet: an earlier version drew labels, dots on
// the line and blurbs in the tooltip, and it fought the data. Here nothing is
// drawn inside the plot area and no text sits on the chart — the label
// appears in the tooltip on hover, the full blurb in the day panel on click.

type MarkerDirection = "up" | "down" | "mixed";

interface EventMarkersOptions {
  markers: { index: number; direction: MarkerDirection }[];
  upColor: string;
  downColor: string;
  mixedColor: string;
}

declare module "chart.js" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface PluginOptionsByType<TType extends ChartType> {
    eventMarkers?: EventMarkersOptions;
  }
}

/** Height of the strip reserved above the plot for the marker rail. */
const MARKER_RAIL = 12;

const eventMarkersPlugin: Plugin<"bar" | "line"> = {
  id: "eventMarkers",
  afterDatasetsDraw(chart, _args, opts) {
    const options = opts as unknown as EventMarkersOptions | undefined;
    if (!options?.markers?.length) return;
    const { ctx, chartArea, scales } = chart;
    const xScale = scales.x;
    if (!xScale) return;

    const w = 3.5; // half-width
    const h = 5.5;
    const cy = chartArea.top - MARKER_RAIL / 2;

    ctx.save();
    for (const { index, direction } of options.markers) {
      const x = xScale.getPixelForValue(index);
      if (!Number.isFinite(x) || x < chartArea.left - 1 || x > chartArea.right + 1) continue;
      ctx.beginPath();
      if (direction === "up") {
        ctx.fillStyle = options.upColor;
        ctx.moveTo(x, cy - h / 2);
        ctx.lineTo(x + w, cy + h / 2);
        ctx.lineTo(x - w, cy + h / 2);
      } else if (direction === "down") {
        ctx.fillStyle = options.downColor;
        ctx.moveTo(x, cy + h / 2);
        ctx.lineTo(x + w, cy - h / 2);
        ctx.lineTo(x - w, cy - h / 2);
      } else {
        // A week or month holding both an up and a down day: a diamond.
        ctx.fillStyle = options.mixedColor;
        ctx.moveTo(x, cy - h / 2);
        ctx.lineTo(x + w, cy);
        ctx.lineTo(x, cy + h / 2);
        ctx.lineTo(x - w, cy);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  },
};

// ── Collection eras ──
// Headlines dated before LIVE_RSS_START were collected after the fact from a
// news-search API; live RSS collection began that day, and backfilled rows
// kept arriving alongside it through BACKFILL_END (see /methodology
// #collection-eras). When the visible range spans the start of live RSS, the
// backfill era gets a faint wash and the boundary a thin dashed line, both
// under the data. As with the event rail, no text sits on the plot: the note
// under the chart and the tooltip say what it means.

const LIVE_RSS_START = "2026-03-25";
const BACKFILL_END = "2026-04-22";

interface CollectionErasOptions {
  /** Fractional x index of the start of live RSS; null when out of view. */
  cutover: number | null;
  color: string;
}

const DAY_MS = 86_400_000;
const dayNumber = (d: string) => Date.parse(d + "T00:00:00Z") / DAY_MS;

/**
 * Where the start of live RSS falls on the category axis, as a fractional
 * index: bucket i spans [i − 0.5, i + 0.5], so a cutover k days into an
 * L-day bucket sits at i − 0.5 + k/L. Null unless the range spans it.
 */
function cutoverIndex(data: BucketPoint[], g: Granularity): number | null {
  const i = data.findIndex((d) => bucketEnd(d.date, g) >= LIVE_RSS_START);
  if (i < 0) return null;
  const start = data[i].date;
  if (start >= LIVE_RSS_START) return i > 0 ? i - 0.5 : null;
  const k = dayNumber(LIVE_RSS_START) - dayNumber(start);
  const len = dayNumber(bucketEnd(start, g)) - dayNumber(start) + 1;
  return i - 0.5 + k / len;
}

/** Tooltip line naming how a bucket's headlines were collected. */
function collectionLabel(key: string, g: Granularity): string | null {
  if (bucketEnd(key, g) < LIVE_RSS_START) return "Backfilled (news-search API)";
  if (key <= BACKFILL_END) return "Backfill + live RSS";
  return null;
}

declare module "chart.js" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface PluginOptionsByType<TType extends ChartType> {
    collectionEras?: CollectionErasOptions;
  }
}

const collectionErasPlugin: Plugin<"bar" | "line"> = {
  id: "collectionEras",
  beforeDatasetsDraw(chart, _args, opts) {
    const options = opts as unknown as CollectionErasOptions | undefined;
    if (options?.cutover == null) return;
    const { ctx, chartArea, scales } = chart;
    const xScale = scales.x;
    if (!xScale) return;
    const x = xScale.getPixelForValue(options.cutover);
    if (!Number.isFinite(x) || x <= chartArea.left || x > chartArea.right) return;

    ctx.save();
    ctx.fillStyle = options.color;
    ctx.globalAlpha = 0.07;
    ctx.fillRect(chartArea.left, chartArea.top, x - chartArea.left, chartArea.bottom - chartArea.top);
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = options.color;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, chartArea.top);
    ctx.lineTo(Math.round(x) + 0.5, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  LineController,
  BarElement,
  BarController,
  Filler,
  Tooltip,
  Legend,
  eventMarkersPlugin,
  collectionErasPlugin
);

interface SentimentChartProps {
  data: BucketPoint[];
  /** Trailing 7-day average per point; null where there isn't a full week (day view only). */
  movingAverage: (number | null)[];
  granularity: Granularity;
  selectedDate: string | null;
  onDateSelect: (date: string | null) => void;
  /** True when the newest point includes today's still-filling day. */
  latestInProgress?: boolean;
  /** True when the view is filtered to one outlet, where a day is often a handful of headlines. */
  oneOutlet?: boolean;
}

function useIsDark() {
  const [isDark, setIsDark] = useState(false);
  useEffect(() => {
    const check = () => setIsDark(document.documentElement.classList.contains("dark"));
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

function getCSSVar(name: string): string {
  if (typeof window === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Half-height of the sentiment axis. Days rarely leave ±0.3, so it stops at
 * ±0.4 and steps up only when a visible point needs the room (single outlets
 * swing much wider). The small margin keeps a dot off the edge.
 */
function axisLimit(data: BucketPoint[]): number {
  const peak = data.reduce((m, d) => Math.max(m, Math.abs(d.mean)), 0) + 0.02;
  return [0.4, 0.6].find((limit) => peak <= limit) ?? 1;
}

const DAILY = "Single day";
const VOLUME = "Headlines";
const AVERAGE: Record<Granularity, string> = {
  day: "7-day average",
  week: "Weekly average",
  month: "Monthly average",
};

const BUCKET_NOUN: Record<Granularity, { singular: string; prev: string }> = {
  day: { singular: "day", prev: "prev day" },
  week: { singular: "week", prev: "prev week" },
  month: { singular: "month", prev: "prev month" },
};

export function SentimentChart({
  data,
  movingAverage,
  granularity,
  selectedDate,
  onDateSelect,
  latestInProgress = false,
  oneOutlet = false,
}: SentimentChartProps) {
  const isDark = useIsDark();
  const selectedIndex = selectedDate
    ? data.findIndex((d) => d.date === selectedDate)
    : -1;

  const isDay = granularity === "day";
  const showMA = isDay && movingAverage.length > 0;

  const chartData: ChartData<"bar" | "line", (number | null)[], string> = useMemo(() => {
    // getCSSVar reads the DOM; referencing `isDark` here makes this memo
    // re-run on theme changes so the colors update.
    void isDark;
    const line = getCSSVar("--color-chart-line");
    const dot = getCSSVar("--color-chart-dot");
    const bar = getCSSVar("--color-chart-bar");
    const surface = getCSSVar("--color-chart-point-border");
    const at = <T,>(normal: T, selected: T) => data.map((_, i) => (i === selectedIndex ? selected : normal));

    const datasets: ChartData<"bar" | "line", (number | null)[], string>["datasets"] = [
      {
        // One line per view: the 7-day average over daily dots, or the weekly
        // or monthly average itself.
        label: isDay ? DAILY : AVERAGE[granularity],
        type: "line" as const,
        data: data.map((d) => d.mean),
        showLine: !isDay,
        borderColor: line,
        borderWidth: 2,
        pointRadius: at(isDay ? 4 : 3, 7),
        pointHoverRadius: 7,
        pointBackgroundColor: at(isDay ? dot : line, line),
        pointBorderColor: surface,
        pointBorderWidth: isDay ? 1 : 2,
        yAxisID: "y",
        order: 2,
      },
      {
        label: VOLUME,
        type: "bar" as const,
        data: data.map((d) => d.count),
        backgroundColor: at(bar, line),
        barPercentage: 0.7,
        categoryPercentage: 0.9,
        borderRadius: 2,
        yAxisID: "y1",
        order: 3,
      },
    ];
    if (showMA) {
      datasets.unshift({
        label: AVERAGE.day,
        type: "line" as const,
        data: movingAverage,
        borderColor: line,
        borderWidth: 2.5,
        pointRadius: 0,
        pointHoverRadius: 0,
        pointBackgroundColor: line,
        yAxisID: "y",
        order: 1,
      });
    }
    return { labels: data.map((d) => d.label), datasets };
  }, [data, movingAverage, selectedIndex, isDark, isDay, showMA, granularity]);

  // Note: reading `isDark` here makes these values reactive to theme changes.
  // getCSSVar reads the DOM, which doesn't tie into React's render cycle on its own.
  void isDark;
  const gridColor = getCSSVar("--color-chart-grid");
  const zeroLineColor = getCSSVar("--color-chart-zero");
  const tickColor = getCSSVar("--color-chart-tick");
  const tooltipBg = isDark ? "#1C1917" : "#FFFFFF";
  const tooltipTitle = isDark ? "#F5F0EB" : "#1C1917";
  const tooltipBody = isDark ? "#A8A29E" : "#78716C";
  const tooltipBorder = isDark ? "rgba(255, 245, 235, 0.08)" : "rgba(120, 100, 80, 0.10)";

  const sansFont = "'DM Sans', ui-sans-serif, system-ui, sans-serif";

  const nouns = BUCKET_NOUN[granularity];
  const limit = axisLimit(data);

  // Notable days that fall in each visible bucket. Weeks and months can hold
  // several, so each bucket keeps its own list for the tooltip.
  const events = useMemo(() => {
    const byBucket = annotationsByBucket(granularity);
    const markers: { index: number; direction: MarkerDirection }[] = [];
    const perBucket: Record<string, SpikeAnnotation[]> = {};
    data.forEach((d, i) => {
      const anns = byBucket.get(d.date);
      if (!anns || anns.length === 0) return;
      perBucket[d.date] = [...anns].sort((a, b) => a.date.localeCompare(b.date));
      const up = anns.some((a) => a.direction === "up");
      const down = anns.some((a) => a.direction === "down");
      markers.push({ index: i, direction: up && down ? "mixed" : up ? "up" : "down" });
    });
    return { markers, perBucket };
  }, [data, granularity]);

  const markerUp = getCSSVar("--color-positive");
  const markerDown = getCSSVar("--color-negative");
  const markerMixed = getCSSVar("--color-text-secondary");

  const cutover = useMemo(() => cutoverIndex(data, granularity), [data, granularity]);
  const eraColor = getCSSVar("--color-text-tertiary");
  // Any visible bucket before live RSS — with or without the cutover in view.
  const showsBackfill = data.length > 0 && data[0].date < LIVE_RSS_START;

  const options: ChartOptions<"bar" | "line"> = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      // Constant, so the plot doesn't jump when a range has no events.
      layout: { padding: { top: MARKER_RAIL } },
      interaction: {
        mode: "index" as const,
        intersect: false,
      },
      onClick: (_event, elements) => {
        if (elements.length === 0) {
          onDateSelect(null);
          return;
        }
        const idx = elements[0].index;
        const clickedDate = data[idx]?.date;
        if (clickedDate) {
          onDateSelect(clickedDate === selectedDate ? null : clickedDate);
        }
      },
      plugins: {
        eventMarkers: {
          markers: events.markers,
          upColor: markerUp,
          downColor: markerDown,
          mixedColor: markerMixed,
        },
        collectionEras: { cutover, color: eraColor },
        legend: { display: false }, // drawn in HTML above the canvas
        tooltip: {
          backgroundColor: tooltipBg,
          titleColor: tooltipTitle,
          bodyColor: tooltipBody,
          borderColor: tooltipBorder,
          borderWidth: 1,
          cornerRadius: 6,
          titleFont: { family: sansFont, size: 12 },
          bodyFont: { family: sansFont, size: 11 },
          footerColor: tooltipBody,
          footerFont: { family: sansFont, size: 10, weight: "normal" as const },
          padding: 10,
          // One row per point, plus the 7-day average where there is one.
          filter: (item) =>
            item.dataset.label !== VOLUME && !(item.dataset.label === AVERAGE.day && item.parsed.y === null),
          callbacks: {
            title: (items) => {
              if (items.length === 0) return "";
              const idx = items[0].dataIndex;
              const key = data[idx]?.date ?? "";
              if (!key) return "";
              return bucketLongLabel(key, granularity);
            },
            // Name the event(s) behind a marker — label only; the blurb
            // lives in the day panel.
            beforeBody: (items) => {
              if (items.length === 0) return [];
              const anns = events.perBucket[data[items[0].dataIndex]?.date ?? ""];
              if (!anns) return [];
              return anns.map((a) => {
                const arrow = a.direction === "up" ? "▲" : "▼";
                return isDay
                  ? `${arrow} ${a.label}`
                  : `${arrow} ${shortDate(a.date)} · ${a.label}`;
              });
            },
            label: (item) => {
              const value = formatScore(item.parsed.y ?? 0);
              if (item.dataset.label === AVERAGE.day) return ` 7-day average ${value}`;
              const d = data[item.dataIndex];
              // Days an outlet didn't publish are missing from the axis, so the
              // point to the left isn't always the day before.
              const left = data[item.dataIndex - 1];
              const prev = left?.date === prevBucketKey(d.date, granularity) ? left : null;
              const change = prev ? ` (${formatScore(d.mean - prev.mean)} vs ${nouns.prev})` : "";
              return ` This ${nouns.singular} ${value}${change}`;
            },
            afterBody: (items) => {
              const d = items.length > 0 ? data[items[0].dataIndex] : undefined;
              if (!d) return [];
              // One outlet's split is counted from loaded headlines, which lag
              // the score on long ranges: leave it out until it adds up.
              const split = d.pos + d.neg + d.neu === d.count ? `: ${d.pos} positive, ${d.neg} critical` : "";
              const lines = [`${d.count.toLocaleString("en-US")} headline${d.count === 1 ? "" : "s"}${split}`];
              if (!isDay) lines.push(`Days ranged ${formatScore(d.min)} to ${formatScore(d.max)}`);
              return lines;
            },
            footer: (items) => {
              if (items.length === 0) return "";
              const key = data[items[0].dataIndex]?.date;
              return (key && collectionLabel(key, granularity)) || "";
            },
          },
        },
      },
      scales: {
        // Two plots on one x axis, stacked rather than overlaid: sentiment
        // above, the number of headlines in a strip below. Never one behind
        // the other, where a bar crossing the line would look like it meant
        // something. The first axis in a stack is the bottom one.
        y1: {
          stack: "plots",
          stackWeight: 1,
          offset: true,
          position: "left" as const,
          beginAtZero: true,
          border: { display: false },
          grid: { display: false },
          ticks: { display: false },
          title: {
            display: true,
            text: "Headlines",
            font: { size: 11, family: sansFont },
            color: tickColor,
          },
        },
        y: {
          stack: "plots",
          stackWeight: 6,
          min: -limit,
          max: limit,
          position: "left" as const,
          title: {
            display: true,
            text: "← more critical    more positive →",
            font: { size: 11, family: sansFont },
            color: tickColor,
          },
          grid: {
            color: (ctx) => (ctx.tick.value === 0 ? zeroLineColor : gridColor),
          },
          ticks: {
            color: tickColor,
            stepSize: limit > 0.6 ? 0.5 : 0.2,
            font: { size: 11, family: sansFont },
            callback: (v) => (Number(v) === 0 ? "0" : formatScore(Number(v), 1)),
          },
        },
        x: {
          grid: { display: false },
          ticks: {
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 16,
            font: { size: 11, family: sansFont },
            color: tickColor,
          },
        },
      },
    }),
    [data, granularity, isDay, nouns.prev, nouns.singular, limit, selectedDate, onDateSelect, events, markerUp, markerDown, markerMixed, cutover, eraColor, gridColor, zeroLineColor, tickColor, tooltipBg, tooltipTitle, tooltipBody, tooltipBorder, sansFont]
  );

  const selectedLabel = selectedDate
    ? bucketLongLabel(selectedDate, granularity)
    : null;

  // The canvas is opaque to screen readers; give it a one-line summary.
  // The same numbers are in the headline stat above and the table below.
  const first = data[0];
  const last = data[data.length - 1];
  const chartSummary =
    first && last
      ? `Sentiment toward AI by ${granularity}, ${bucketLongLabel(first.date, granularity)} to ${bucketLongLabel(last.date, granularity)}. Latest value ${last.mean >= 0 ? "+" : "−"}${Math.abs(last.mean).toFixed(2)} across ${last.count} headlines${latestInProgress ? ` so far (this ${granularity} is still being collected)` : ""}. Select a point to list that ${granularity}'s headlines.`
      : "Sentiment toward AI over time. No data in the selected range.";

  return (
    <div>
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-text-secondary">
        <span className="inline-flex items-center gap-2">
          <span className="h-0.5 w-5 bg-chart-line" aria-hidden="true" />
          {AVERAGE[granularity]}
        </span>
        {isDay && (
          <span className="inline-flex items-center gap-2">
            <span className="size-2 rounded-full bg-chart-dot" aria-hidden="true" />
            {DAILY}
          </span>
        )}
      </p>
      <div className="h-[340px] sm:h-[460px] cursor-pointer">
        <Chart
          key={isDark ? "dark" : "light"}
          type="bar"
          data={chartData}
          options={options}
          role="img"
          aria-label={chartSummary}
        />
      </div>
      {selectedLabel ? (
        <div className="mt-3">
          <span className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <span className="w-2 h-2 rounded-full bg-accent" />
            Showing headlines for{" "}
            <span className="font-medium text-text-primary">{selectedLabel}</span>
            <button
              type="button"
              onClick={() => onDateSelect(null)}
              aria-label="Clear day selection"
              className="ml-1 text-text-tertiary hover:text-text-primary cursor-pointer"
            >
              <span aria-hidden="true">&times;</span>
            </button>
          </span>
        </div>
      ) : (
        <div className="mt-3">
          <span className="text-sm text-text-secondary leading-relaxed">
            {limit < 1 && "The full scale runs from −1 to +1. "}
            {isDay &&
              (oneOutlet
                ? "One outlet's day is often only a few headlines, so follow the line rather than the dots. "
                : "One day can move about 0.1 by chance, or 0.2 on a quiet weekend; the line evens that out. ")}
            Select any {nouns.singular} for its headlines
            {events.markers.length > 0 && (
              <>
                {" "}&middot;{" "}
                <span className="text-positive" aria-hidden="true">▲</span>
                <span className="text-negative" aria-hidden="true">▼</span>{" "}
                mark notable days
                {events.markers.some((m) => m.direction === "mixed") && (
                  <>
                    {", "}
                    <span aria-hidden="true">◆</span> a {nouns.singular} with both
                  </>
                )}
              </>
            )}
            {showsBackfill && (
              <>
                {" "}&middot;{" "}
                {cutover !== null ? "shaded: " : ""}
                <Link
                  href="/methodology#collection-eras"
                  prefetch={false}
                  className="underline decoration-border underline-offset-2 hover:text-text-primary"
                >
                  backfilled
                </Link>{" "}
                before live RSS began Mar 25, 2026
              </>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
