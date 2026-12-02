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
import { bucketEnd, bucketLongLabel } from "@/lib/bucketing";
import { annotationsByBucket, type SpikeAnnotation } from "@/lib/annotations";
import { shortDate } from "@/lib/format";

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
  movingAverage: number[];
  granularity: Granularity;
  selectedDate: string | null;
  onDateSelect: (date: string | null) => void;
  /** True when the newest point includes today's still-filling day. */
  latestInProgress?: boolean;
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

const BUCKET_NOUN: Record<Granularity, { singular: string; prev: string; volume: string }> = {
  day: { singular: "day", prev: "prev day", volume: "Headlines" },
  week: { singular: "week", prev: "prev week", volume: "Headlines (wk)" },
  month: { singular: "month", prev: "prev month", volume: "Headlines (mo)" },
};

export function SentimentChart({
  data,
  movingAverage,
  granularity,
  selectedDate,
  onDateSelect,
  latestInProgress = false,
}: SentimentChartProps) {
  const isDark = useIsDark();
  const selectedIndex = selectedDate
    ? data.findIndex((d) => d.date === selectedDate)
    : -1;

  const isDay = granularity === "day";
  const showMA = isDay && movingAverage.length > 0;

  const chartData: ChartData<"bar" | "line", number[], string> = useMemo(() => {
    // getCSSVar reads the DOM; referencing `isDark` here makes this memo
    // re-run on theme changes so the colors update.
    void isDark;
    const labels = data.map((d) => d.label);
    const sentiment = data.map((d) => d.mean);
    const minArr = data.map((d) => d.min);
    const maxArr = data.map((d) => d.max);
    const posCounts = data.map((d) => d.pos);
    const negCounts = data.map((d) => d.neg);

    const chartPoint = getCSSVar("--color-chart-point");
    const chartPointSelected = getCSSVar("--color-chart-point-selected");
    const chartPointBorder = getCSSVar("--color-chart-point-border");
    const chartPosBar = getCSSVar("--color-chart-pos-bar");
    const chartPosBarActive = getCSSVar("--color-chart-pos-bar-active");
    const chartPosBorder = getCSSVar("--color-chart-pos-border");
    const chartNegBar = getCSSVar("--color-chart-neg-bar");
    const chartNegBarActive = getCSSVar("--color-chart-neg-bar-active");
    const chartNegBorder = getCSSVar("--color-chart-neg-border");
    const chartLine = getCSSVar("--color-chart-line");
    const chartLineFill = getCSSVar("--color-chart-line-fill");
    const chartMa = getCSSVar("--color-chart-ma");

    const pointRadii = data.map((_, i) => (i === selectedIndex ? 8 : isDay ? 4 : 3));
    const pointBg = data.map((_, i) =>
      i === selectedIndex ? chartPointSelected : chartPoint
    );
    const pointBorder = data.map(() => chartPointBorder);

    const posBarColors = data.map((_, i) =>
      i === selectedIndex ? chartPosBarActive : chartPosBar
    );
    const negBarColors = data.map((_, i) =>
      i === selectedIndex ? chartNegBarActive : chartNegBar
    );

    const datasets: ChartData<"bar" | "line", number[], string>["datasets"] = [
      {
        label: "Positive",
        type: "bar" as const,
        data: posCounts,
        backgroundColor: posBarColors,
        borderColor: chartPosBorder,
        borderWidth: 1,
        barPercentage: 0.7,
        categoryPercentage: 0.85,
        yAxisID: "y1",
        order: 3,
        stack: "headlines",
      },
      {
        label: "Negative",
        type: "bar" as const,
        data: negCounts,
        backgroundColor: negBarColors,
        borderColor: chartNegBorder,
        borderWidth: 1,
        barPercentage: 0.7,
        categoryPercentage: 0.85,
        yAxisID: "y1",
        order: 3,
        stack: "headlines",
      },
    ];

    // Volatility band (week/month only)
    if (!isDay) {
      datasets.push(
        {
          label: "__band_high",
          type: "line" as const,
          data: maxArr,
          borderColor: "transparent",
          backgroundColor: "transparent",
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
          tension: 0.3,
          yAxisID: "y",
          order: 5,
        },
        {
          label: "__band_low",
          type: "line" as const,
          data: minArr,
          borderColor: "transparent",
          backgroundColor: chartLineFill,
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: "-1",
          tension: 0.3,
          yAxisID: "y",
          order: 5,
        }
      );
    }

    datasets.push({
      label: "Sentiment",
      type: "line" as const,
      data: sentiment,
      borderColor: chartLine,
      backgroundColor: chartLineFill,
      fill: false,
      tension: 0.3,
      pointRadius: pointRadii,
      pointHoverRadius: 7,
      pointBackgroundColor: pointBg,
      pointBorderColor: pointBorder,
      pointBorderWidth: 2,
      borderWidth: 2.75,
      spanGaps: true,
      yAxisID: "y",
      order: 1,
    });

    if (showMA) {
      datasets.push({
        label: "7-day avg",
        type: "line" as const,
        data: movingAverage,
        borderColor: chartMa,
        borderDash: [6, 3],
        borderWidth: 1.5,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointBackgroundColor: chartMa,
        fill: false,
        tension: 0.3,
        spanGaps: true,
        yAxisID: "y",
        order: 2,
      });
    }

    return { labels, datasets };
  }, [data, movingAverage, selectedIndex, isDark, isDay, showMA]);

  // Note: reading `isDark` here makes these values reactive to theme changes.
  // getCSSVar reads the DOM, which doesn't tie into React's render cycle on its own.
  void isDark;
  const gridColor = getCSSVar("--color-chart-grid");
  const zeroLineColor = getCSSVar("--color-chart-zero");
  const tickColor = getCSSVar("--color-chart-tick");
  const legendColor = getCSSVar("--color-chart-legend");
  const tooltipBg = isDark ? "#1C1917" : "#FFFFFF";
  const tooltipTitle = isDark ? "#F5F0EB" : "#1C1917";
  const tooltipBody = isDark ? "#A8A29E" : "#78716C";
  const tooltipBorder = isDark ? "rgba(255, 245, 235, 0.08)" : "rgba(120, 100, 80, 0.10)";

  const monoFont = "'JetBrains Mono', ui-monospace, monospace";
  const sansFont = "'DM Sans', ui-sans-serif, system-ui, sans-serif";

  const nouns = BUCKET_NOUN[granularity];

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
        legend: {
          display: true,
          position: "top" as const,
          labels: {
            usePointStyle: true,
            boxWidth: 8,
            font: { size: 11, family: monoFont },
            color: legendColor,
            filter: (item) => {
              const t = item.text ?? "";
              if (t.startsWith("__band")) return false;
              if (t === "Positive" || t === "Negative") return false;
              return true;
            },
          },
        },
        tooltip: {
          backgroundColor: tooltipBg,
          titleColor: tooltipTitle,
          bodyColor: tooltipBody,
          borderColor: tooltipBorder,
          borderWidth: 1,
          cornerRadius: 6,
          titleFont: { family: sansFont, size: 12 },
          bodyFont: { family: monoFont, size: 11 },
          footerColor: tooltipBody,
          footerFont: { family: monoFont, size: 10, weight: "normal" as const },
          padding: 10,
          filter: (item) => !item.dataset.label?.startsWith("__band"),
          callbacks: {
            labelColor: (item) => {
              // Pre-composited colors that match how the bars actually
              // render on the chart background per theme.
              const label = item.dataset.label;
              const swatch = (dark: string, light: string) => {
                const c = isDark ? dark : light;
                return { backgroundColor: c, borderColor: c };
              };
              if (label === "Positive") return swatch("#24835F", "#62CFAA");
              if (label === "Negative") return swatch("#8F434D", "#F6899B");
              if (label === "Sentiment") return swatch("#F59E0B", "#D97706");
              if (label === "7-day avg") return swatch("#5C5A57", "#C4C0BA");
              return { backgroundColor: "transparent", borderColor: "transparent" };
            },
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
              if (item.dataset.label === "Positive")
                return `  Positive headlines: ${item.parsed.y}`;
              if (item.dataset.label === "Negative")
                return `  Negative headlines: ${item.parsed.y}`;
              if (item.dataset.label === "7-day avg")
                return `  7-day avg: ${(item.parsed.y ?? 0).toFixed(3)}`;
              if (item.dataset.label === "Sentiment") {
                const idx = item.dataIndex;
                const score = item.parsed.y ?? 0;
                const prevScore = idx > 0 ? data[idx - 1]?.mean : null;
                const delta = prevScore !== null ? score - prevScore : null;
                const deltaStr = delta !== null
                  ? ` (${delta >= 0 ? "+" : ""}${delta.toFixed(3)} vs ${nouns.prev})`
                  : "";
                const rangeStr = !isDay
                  ? `  Range: ${data[idx].min.toFixed(2)} .. ${data[idx].max.toFixed(2)}\n`
                  : "";
                return `${rangeStr}  Sentiment: ${score >= 0 ? "+" : ""}${score.toFixed(3)}${deltaStr}`;
              }
              return `${item.dataset.label}: ${item.parsed.y}`;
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
        y: {
          min: -1,
          max: 1,
          position: "left" as const,
          title: {
            display: true,
            text: "Sentiment (-1 neg / +1 pos)",
            font: { size: 11, family: sansFont },
            color: tickColor,
          },
          grid: {
            color: (ctx) => (ctx.tick.value === 0 ? zeroLineColor : gridColor),
          },
          border: {
            dash: (ctx) => (ctx.tick.value === 0 ? [] : [4, 4]),
          },
          ticks: { color: tickColor, font: { size: 10, family: monoFont } },
        },
        y1: {
          position: "right" as const,
          beginAtZero: true,
          stacked: true,
          title: {
            display: true,
            text: nouns.volume,
            font: { size: 11, family: sansFont },
            color: tickColor,
          },
          grid: { drawOnChartArea: false },
          ticks: { precision: 0, color: tickColor, font: { size: 10, family: monoFont } },
        },
        x: {
          title: { display: false },
          stacked: true,
          ticks: {
            maxRotation: 45,
            autoSkip: true,
            maxTicksLimit: 25,
            font: { size: 10, family: monoFont },
            color: tickColor,
          },
        },
      },
    }),
    [data, granularity, isDark, isDay, nouns.prev, nouns.volume, selectedDate, onDateSelect, events, markerUp, markerDown, markerMixed, cutover, eraColor, gridColor, zeroLineColor, tickColor, legendColor, tooltipBg, tooltipTitle, tooltipBody, tooltipBorder, monoFont, sansFont]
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
    <div className="bg-card border border-border rounded-lg p-3 sm:p-5 min-h-[340px] sm:min-h-[540px] cursor-pointer chart-glow card-glow">
      <div className="h-[280px] sm:h-[500px] relative z-10">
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
        <div className="mt-3 text-center">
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
        <div className="mt-3 text-center">
          <span className="text-xs text-text-tertiary">
            Click any {nouns.singular} for headlines
            {events.markers.length > 0 && (
              <>
                {" "}&middot;{" "}
                <span className="text-positive" aria-hidden="true">▲</span>
                <span className="text-negative" aria-hidden="true">▼</span>{" "}
                mark notable days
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
