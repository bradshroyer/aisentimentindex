import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDailyScores, fetchExtremeHeadlines } from "@/lib/data";
import { SPIKE_ANNOTATIONS } from "@/lib/annotations";
import { lastCompleteDay, utcToday } from "@/lib/api";
import { addDays } from "@/lib/bucketing";
import { formatScore, longDate, monthLabel, shortDate, toneClass } from "@/lib/format";
import {
  MIN_HEADLINES_FOR_YEAR_SOURCE,
  aggregate,
  metaDescription,
  summarizeMonths,
  yearLabel,
  yearSummary,
} from "@/lib/recaps";
import {
  EQUAL_WEIGHT_MIN_HEADLINES,
  LAST_BACKFILL_DAY,
  MIN_DAYS_FOR_YEAR_CLAIM,
  RSS_INGEST_START,
  between,
  clip,
  equalWeightMean,
  outletDirection,
  periodStats,
  yearBounds,
  yearOverYearChecks,
  type MethodCheck,
  type PeriodStats,
} from "@/lib/stats";
import type { SourceRow } from "@/lib/recaps";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { SCORER_NAME, SITE_HOST, SITE_NAME, SITE_URL, pageMeta } from "@/lib/site";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import {
  Breadcrumbs,
  DistributionBar,
  HeadlineList,
  JsonLd,
  LINK_CLASS,
  MonthBars,
  PrevNext,
  SectionHeading,
  SectionLabel,
  breadcrumbJsonLd,
  type Crumb,
} from "@/components/content";

// Year in review: one indexable page per calendar year, the long-range
// companion to the monthly recaps. Every number is computed at render time
// from daily_scores (lib/stats.ts) — the same rows the chart and the recaps
// use — except the strongest headlines, which come from two small queries.
// Rendered on first request, then ISR; nothing is prebuilt.
export const revalidate = 21600;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

const TOP_HEADLINES = 5;

type Props = { params: Promise<{ year: string }> };

async function loadYear(param: string) {
  if (!/^\d{4}$/.test(param)) return null;
  const year = parseInt(param, 10);
  const dailyScores = await getDailyScores();
  // The day in progress is a partial reading: every number stops at the last
  // complete day.
  const last = lastCompleteDay(dailyScores, utcToday());
  if (!last) return null;
  const through = last.date;
  const bounds = clip(yearBounds(year), through);
  if (bounds.from > bounds.to) return null;
  const days = between(dailyScores, bounds.from, bounds.to);
  if (days.length === 0) return null;

  const stats = periodStats(dailyScores, bounds);
  const prevBounds = yearBounds(year - 1);
  const prevDays = between(dailyScores, prevBounds.from, prevBounds.to);
  // Only a previous year the index covers from January counts as a whole
  // year to compare with.
  const prev =
    prevDays.length > 0 && prevDays[0].date <= `${year - 1}-01-31` ? periodStats(dailyScores, prevBounds) : null;
  const hasNext = dailyScores.some((d) => d.date.startsWith(`${year + 1}-`) && d.date <= through);
  const partial = bounds.to < `${year}-12-31`;
  // Prose that says how this year compares with the last waits until a year in
  // progress has enough days to mean something; the tables still show both.
  const comparable = prev !== null && (!partial || stats.days >= MIN_DAYS_FOR_YEAR_CLAIM);

  return {
    year,
    through,
    dailyScores,
    days,
    stats,
    prev,
    hasNext,
    partial,
    comparable,
    months: summarizeMonths(days),
    outlets: prev ? outletDirection(dailyScores, prevBounds, bounds) : null,
    checks: yearOverYearChecks(dailyScores, year, through),
  };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadYear>>>;

function pageTitle(year: number, partial: boolean): string {
  return `${yearLabel(year, partial)}: how ${ACTIVE_SOURCE_COUNT} news outlets covered AI`;
}

function summaryOf(y: Loaded): string[] {
  return yearSummary({
    year: y.year,
    stats: y.stats,
    partial: y.partial,
    months: y.months,
    prev: y.comparable ? y.prev : null,
    outlets: y.comparable ? y.outlets : null,
  });
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { year } = await params;
  const loaded = await loadYear(year);
  if (!loaded) return { title: "Year not found" };
  return pageMeta({
    title: pageTitle(loaded.year, loaded.partial),
    description: metaDescription(summaryOf(loaded)),
    path: `/year/${loaded.year}`,
    // The route's own opengraph-image/twitter-image files supply the card.
    image: `/year/${loaded.year}/opengraph-image`,
  });
}

/** Which collection method a year's headlines came from (see /methodology#collection-eras). */
function collectionOf(year: number): "backfill" | "mixed" | "rss" {
  if (`${year}-12-31` < RSS_INGEST_START) return "backfill";
  if (`${year}-01-01` > LAST_BACKFILL_DAY) return "rss";
  return "mixed";
}

function CollectionNote({ year, hasPrev }: { year: number; hasPrev: boolean }) {
  const kind = collectionOf(year);
  const prevKind = collectionOf(year - 1);
  const eras = (
    <Link href="/methodology#collection-eras" className={LINK_CLASS}>
      collection eras
    </Link>
  );
  return (
    <p className="text-xs text-text-secondary leading-relaxed border-l-2 border-accent/60 pl-3">
      <span className="text-text-primary">How this year was collected:</span>{" "}
      {kind === "backfill" && (
        <>
          every headline on this page is backfill. It was collected after the fact, in March and April
          2026, from a news-search API (NewsAPI.ai), not from the outlets&rsquo; RSS feeds, which the
          index began reading live on {longDate(RSS_INGEST_START)}. The backfill searched each
          outlet&rsquo;s whole website, so it found a somewhat different set of stories than the feeds
          carry. See {eras}.
        </>
      )}
      {kind === "mixed" && (
        <>
          headlines dated before {longDate(RSS_INGEST_START)}{" "}come from a news-search backfill
          (NewsAPI.ai), collected after the fact; live collection from each outlet&rsquo;s RSS feed began
          that day, and from {longDate(addDays(LAST_BACKFILL_DAY, 1))} it is the only source.
          {hasPrev && prevKind === "backfill" && (
            <>
              {" "}All of {year - 1} is backfill, so a comparison with {year - 1}{" "}mixes a change in
              coverage with a change in method. In the weeks both methods ran, RSS readings came out
              higher than the backfill&rsquo;s for the same outlets; if that gap holds, the switch makes{" "}
              {year} look more positive, hiding part of a decline rather than creating one. The checks
              below compare like with like.
            </>
          )}{" "}
          See {eras}.
        </>
      )}
      {kind === "rss" && (
        <>every headline on this page was collected live from the outlets&rsquo; RSS feeds. See {eras}.</>
      )}
    </p>
  );
}

/** Headline-weighted, day-averaged and equal-weight means for this year and the last. */
function WeightingTable({ year, label, stats, prev }: { year: number; label: string; stats: PeriodStats; prev: PeriodStats | null }) {
  const rows: { name: string; get: (p: PeriodStats) => number | null; note: string }[] = [
    { name: "Headline-weighted", get: (p) => p.headlineWeighted, note: "every headline counts once; what the chart shows" },
    { name: "Day-averaged", get: (p) => p.dayAveraged, note: "every day counts once" },
    {
      name: "Equal weight by outlet",
      get: (p) => p.equalWeight,
      note: `every outlet with ${EQUAL_WEIGHT_MIN_HEADLINES}+ headlines counts once`,
    },
  ];
  const th = "px-2 py-3 font-normal text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary";
  const val = (v: number | null) =>
    v === null ? <span className="text-text-tertiary">—</span> : <span className={toneClass(v)}>{formatScore(v, 3)}</span>;
  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-x-auto">
      <table className="w-full text-xs font-mono tabular-nums">
        <caption className="sr-only">
          The {label} mean under three weightings{prev ? `, next to ${year - 1}` : ""}.
        </caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${th} pl-4 text-left`}>Weighting</th>
            {prev && <th scope="col" className={`${th} text-right`}>{year - 1}</th>}
            <th scope="col" className={`${th} text-right`}>{label}</th>
            {prev && <th scope="col" className={`${th} pr-4 text-right`}>Change</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const now = r.get(stats);
            const before = prev ? r.get(prev) : null;
            return (
              <tr key={r.name} className="border-b border-border/60 last:border-b-0">
                <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary">
                  {r.name}
                  <span className="block text-[10px] text-text-tertiary normal-case">{r.note}</span>
                </th>
                {prev && <td className="px-2 py-2.5 text-right">{val(before)}</td>}
                <td className="px-2 py-2.5 text-right">{val(now)}</td>
                {prev && (
                  <td className="px-2 pr-4 py-2.5 text-right text-text-secondary">
                    {now !== null && before !== null ? formatScore(now - before, 3) : "—"}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function periodLabel(p: { from: string; to: string }): string {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return `${shortDate(p.from, !sameYear)} – ${shortDate(p.to, true)}`;
}

const CHECK_NAMES: Record<MethodCheck["key"], { name: string; detail: string }> = {
  published: {
    name: "As published",
    detail: "Whole years, both collection methods as they fall.",
  },
  "pre-rss": {
    name: "Before live collection",
    detail: "The same weeks of each year, ending the day before live RSS began: almost entirely backfill on both sides.",
  },
  "rss-only": {
    name: "Live RSS only",
    detail: "Early against late in the months collected entirely by RSS.",
  },
};

function MethodChecks({ checks }: { checks: MethodCheck[] }) {
  const th = "px-2 py-3 font-normal text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary";
  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-x-auto">
      <table className="w-full text-xs font-mono tabular-nums">
        <caption className="sr-only">
          The change in the index and the number of outlets that read lower, under the published comparison
          and two comparisons that hold the collection method fixed.
        </caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${th} pl-4 text-left`}>Comparison</th>
            <th scope="col" className={`${th} text-right`}>Before</th>
            <th scope="col" className={`${th} text-right`}>After</th>
            <th scope="col" className={`${th} pr-4 text-right`}>
              Outlets<span className="block">lower</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {checks.map((c) => (
            <tr key={c.key} className="border-b border-border/60 last:border-b-0 align-top">
              <th scope="row" className="px-2 pl-4 py-3 text-left font-normal text-text-primary">
                {CHECK_NAMES[c.key].name}
                <span className="hidden sm:block text-[10px] text-text-tertiary normal-case leading-snug max-w-[28ch]" aria-hidden="true">
                  {CHECK_NAMES[c.key].detail}
                </span>
              </th>
              <td className="px-2 py-3 text-right">
                {c.before.headlineWeighted !== null && (
                  <span className={toneClass(c.before.headlineWeighted)}>{formatScore(c.before.headlineWeighted, 3)}</span>
                )}
                <span className="block text-[10px] text-text-tertiary">{periodLabel(c.before)}</span>
              </td>
              <td className="px-2 py-3 text-right">
                {c.after.headlineWeighted !== null && (
                  <span className={toneClass(c.after.headlineWeighted)}>{formatScore(c.after.headlineWeighted, 3)}</span>
                )}
                <span className="block text-[10px] text-text-tertiary">{periodLabel(c.after)}</span>
              </td>
              <td className="px-2 pr-4 py-3 text-right text-text-primary">
                {c.outlets.lower}/{c.outlets.compared}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Each outlet's mean in two periods as a slope chart (server SVG). Labels on
 * the right are nudged apart so close values don't overprint; the table under
 * it carries the exact numbers.
 */
function SlopeChart({
  rows,
  leftLabel,
  rightLabel,
}: {
  rows: { source: string; before: number; after: number }[];
  leftLabel: string;
  rightLabel: string;
}) {
  const W = 440, H = 300, TOP = 28, BOTTOM = 12, X0 = 70, X1 = 240;
  const values = rows.flatMap((r) => [r.before, r.after]);
  const lo = Math.min(-0.1, ...values), hi = Math.max(0.1, ...values);
  const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - BOTTOM);

  // Nudge label positions so they sit at least GAP apart, within the plot.
  const GAP = 13;
  const nudge = (ys: { key: string; y: number }[]) => {
    const s = [...ys].sort((a, b) => a.y - b.y);
    for (let i = 1; i < s.length; i++) s[i].y = Math.max(s[i].y, s[i - 1].y + GAP);
    const overflow = s.length ? s[s.length - 1].y - (H - 2) : 0;
    if (overflow > 0) {
      s[s.length - 1].y -= overflow;
      for (let i = s.length - 2; i >= 0; i--) s[i].y = Math.min(s[i].y, s[i + 1].y - GAP);
    }
    return new Map(s.map((l) => [l.key, l.y]));
  };
  const right = nudge(rows.map((r) => ({ key: r.source, y: y(r.after) + 4 })));
  const left = nudge(rows.map((r) => ({ key: r.source, y: y(r.before) + 4 })));
  const stroke = (r: { before: number; after: number }) =>
    r.after < r.before ? "stroke-negative" : r.after > r.before ? "stroke-positive" : "stroke-neutral";

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-xl mx-auto h-auto font-mono" aria-hidden="true">
      <text x={X0} y={12} textAnchor="middle" className="fill-text-tertiary" fontSize="10">
        {leftLabel}
      </text>
      <text x={X1} y={12} textAnchor="middle" className="fill-text-tertiary" fontSize="10">
        {rightLabel}
      </text>
      <line x1={X0 - 8} x2={X1 + 8} y1={y(0)} y2={y(0)} className="stroke-border" strokeDasharray="3 3" />
      {rows.map((r) => (
        <g key={r.source}>
          <line x1={X0} x2={X1} y1={y(r.before)} y2={y(r.after)} className={stroke(r)} strokeWidth="1.5" strokeOpacity="0.75" />
          <circle cx={X0} cy={y(r.before)} r="2.5" className="fill-text-tertiary" />
          <circle cx={X1} cy={y(r.after)} r="2.5" className="fill-text-primary" />
          <text x={X0 - 12} y={left.get(r.source)} textAnchor="end" className="fill-text-tertiary" fontSize="9">
            {formatScore(r.before)}
          </text>
          <text x={X1 + 10} y={right.get(r.source)} className="fill-text-secondary" fontSize="10">
            {formatScore(r.after)} {r.source}
          </text>
        </g>
      ))}
    </svg>
  );
}

interface OutletRow {
  source: string;
  early: SourceRow | null;
  late: SourceRow | null;
}

/** Change between the two years; rows missing a side sort last. */
function change(r: OutletRow): number {
  return r.early && r.late ? r.late.mean - r.early.mean : Number.POSITIVE_INFINITY;
}

function OutletTable({
  rows,
  leftLabel,
  rightLabel,
}: {
  rows: OutletRow[];
  leftLabel: string;
  /** Empty when there is no second year to compare with. */
  rightLabel: string;
}) {
  const cell = (r: SourceRow | null) =>
    r ? (
      <>
        <span className={toneClass(r.mean)}>{formatScore(r.mean)}</span>{" "}
        <span className="block sm:inline text-[10px] text-text-tertiary">{r.count.toLocaleString("en-US")}</span>
      </>
    ) : (
      <span className="text-text-tertiary">—</span>
    );
  const th = "px-2 py-3 font-normal text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary";
  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-x-auto">
      <table className="w-full text-xs font-mono tabular-nums">
        <caption className="sr-only">
          Each outlet&rsquo;s average sentiment toward AI in {leftLabel}
          {rightLabel && ` and ${rightLabel}`}, with headline counts{rightLabel && " and the change, biggest drop first"}.
        </caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${th} pl-4 text-left`}>Outlet</th>
            <th scope="col" className={`${th} text-right`}>{leftLabel}</th>
            {rightLabel && <th scope="col" className={`${th} text-right`}>{rightLabel}</th>}
            {rightLabel && <th scope="col" className={`${th} pr-4 text-right`}>Change</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.source} className="border-b border-border/60 last:border-b-0">
              <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary">
                {r.source}
              </th>
              <td className="px-2 py-2.5 text-right whitespace-nowrap">{cell(r.early)}</td>
              {rightLabel && <td className="px-2 py-2.5 text-right whitespace-nowrap">{cell(r.late)}</td>}
              {rightLabel && (
                <td className="px-2 pr-4 py-2.5 text-right text-text-secondary">
                  {r.early && r.late ? formatScore(r.late.mean - r.early.mean) : "—"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function YearPage({ params }: Props) {
  const { year: param } = await params;
  const y = await loadYear(param);
  if (!y) notFound();

  const { year, through, dailyScores, days, stats, prev, partial, months, checks } = y;
  const label = yearLabel(year, partial);
  const path = `/year/${year}`;
  const crumbs: Crumb[] = [
    { label: "Dashboard", href: "/" },
    { label: String(year) },
  ];
  const summary = summaryOf(y);
  const [lead, ...rest] = y.comparable && y.outlets && y.outlets.compared > 0 ? summary : [null, ...summary];
  const totals = aggregate(days);

  // Outlets: every outlet with enough headlines this year, next to the
  // previous year (or, for the first year, the next one) so every year page
  // shows how outlets moved. The prose names only outlets listed here.
  const pairYear = prev ? year - 1 : y.hasNext ? year + 1 : null;
  const pairStats =
    pairYear === null ? null : pairYear < year ? prev! : periodStats(dailyScores, clip(yearBounds(pairYear), through));
  const pairBy = new Map((pairStats?.outlets ?? []).map((o) => [o.source, o]));
  const pairRow = (source: string) => {
    const o = pairBy.get(source);
    return o && o.count >= EQUAL_WEIGHT_MIN_HEADLINES ? o : null;
  };
  const thisFirst = pairYear === null || pairYear > year;
  const outletRows: OutletRow[] = stats.outlets
    .filter((o) => o.count >= EQUAL_WEIGHT_MIN_HEADLINES)
    .map((o) => (thisFirst ? { source: o.source, early: o, late: pairRow(o.source) } : { source: o.source, early: pairRow(o.source), late: o }))
    .sort((p, q) => change(p) - change(q));
  const lateYear = pairYear === null ? year : Math.max(year, pairYear);
  const pairLabels: [string, string] = thisFirst
    ? [String(year), pairYear === null ? "" : yearLabel(lateYear, through < `${lateYear}-12-31`)]
    : [String(pairYear), label];
  const slopeRows = outletRows
    .filter((r) => r.early && r.late)
    .map((r) => ({ source: r.source, before: r.early!.mean, after: r.late!.mean }));

  const equalWeightByMonth = Object.fromEntries(months.map((m) => [m.month, equalWeightMean(m.bySource)]));
  const events = SPIKE_ANNOTATIONS.filter((a) => a.date.startsWith(`${year}-`)).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  const { positive, negative } = await fetchExtremeHeadlines(stats.from, stats.to, TOP_HEADLINES);
  const topPositive = positive.filter((h) => h.score > 0.05);
  const topNegative = negative.filter((h) => h.score < -0.05);
  const named = stats.outlets.filter((o) => o.count >= MIN_HEADLINES_FOR_YEAR_SOURCE);

  const citeTitle = pageTitle(year, partial);
  const totalHeadlines = dailyScores.reduce((sum, d) => sum + d.count, 0);

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, crumbs, path)} />
      <SiteHeader
        className="mb-10"
        ownHeading
        tagline={<>Year in review &mdash; a year of AI coverage in one page.</>}
      />

      <article className="max-w-3xl mx-auto space-y-12">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={crumbs} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">{citeTitle}</h1>
          {lead && <p className="font-serif text-lg sm:text-xl text-text-primary leading-snug">{lead}</p>}
          <CollectionNote year={year} hasPrev={prev !== null} />
        </header>

        <section className="animate-in delay-1 rounded-xl border border-border bg-card card-glow px-5 py-5 sm:px-6 sm:py-6">
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-text-tertiary">
            Yearly mean, headline-weighted
            {partial && <span className="text-accent"> &middot; through {longDate(through)}</span>}
          </p>
          <div className="mt-2 flex items-baseline gap-x-5 gap-y-2 flex-wrap">
            <span
              className={`text-5xl sm:text-6xl font-mono font-medium tabular-nums tracking-tight leading-none ${toneClass(stats.headlineWeighted ?? 0)}`}
            >
              {formatScore(stats.headlineWeighted ?? 0, 3)}
            </span>
            {prev && prev.headlineWeighted !== null && stats.headlineWeighted !== null && (
              <span className="text-sm font-mono tabular-nums text-text-secondary">
                {stats.headlineWeighted - prev.headlineWeighted >= 0 ? "▲" : "▼"}{" "}
                {Math.abs(stats.headlineWeighted - prev.headlineWeighted).toFixed(3)}
                <span className="text-text-tertiary"> vs {formatScore(prev.headlineWeighted, 3)} in {year - 1}</span>
              </span>
            )}
          </div>
          <div className="mt-5">
            <DistributionBar
              pos={totals.pos}
              neu={totals.neu}
              neg={totals.neg}
              countLabel={`${totals.count.toLocaleString("en-US")} headlines · ${stats.days} days`}
            />
          </div>
        </section>

        <section className="animate-in delay-2 space-y-5">
          <p className="text-sm text-text-secondary leading-relaxed">{rest.join(" ")}</p>
          <WeightingTable year={year} label={label} stats={stats} prev={prev} />
        </section>

        {checks && (
          <section className="animate-in delay-2" aria-labelledby="checks">
            <SectionLabel>Robustness</SectionLabel>
            <SectionHeading>
              <span id="checks">Is the drop an artifact of the collection switch?</span>
            </SectionHeading>
            <p className="text-sm text-text-secondary leading-relaxed mb-5">
              {year - 1} and {year} were collected differently, so the published comparison mixes coverage with
              method. The two rows under it hold the method fixed: the same weeks of each year before live
              collection began (almost entirely backfill on both sides), and early against late months of
              live RSS collection. Outlets count where they have at least{" "}
              {EQUAL_WEIGHT_MIN_HEADLINES} headlines on both sides; means are headline-weighted.
            </p>
            <MethodChecks checks={checks} />
          </section>
        )}

        <section className="animate-in delay-3">
          <SectionLabel>Month by month</SectionLabel>
          <SectionHeading>{label}, one bar per month</SectionHeading>
          <MonthBars months={months} marks={equalWeightByMonth} />
          <p className="mt-3 text-[11px] font-mono text-text-tertiary leading-relaxed">
            Bars are the headline-weighted monthly mean; the thin line across each bar is the same month with
            every outlet weighted equally, which removes the pull of high-volume outlets.
            {months.some((m) => m.partial) && " The faded bar is the month in progress."} Select a month for
            its recap.
          </p>
          <div className="mt-4 rounded-xl border border-border bg-card card-glow overflow-x-auto">
            <table className="w-full text-xs font-mono tabular-nums">
              <caption className="sr-only">Monthly means for {label} under two weightings, with headline counts.</caption>
              <thead className="border-b border-border">
                <tr className="text-[10px] uppercase tracking-[0.18em] text-text-tertiary">
                  <th scope="col" className="px-2 pl-4 py-3 text-left font-normal">Month</th>
                  <th scope="col" className="px-2 py-3 text-right font-normal">Headlines</th>
                  <th scope="col" className="px-2 py-3 text-right font-normal">Headline-wtd</th>
                  <th scope="col" className="px-2 pr-4 py-3 text-right font-normal">Equal-wtd</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => {
                  const eq = equalWeightByMonth[m.month];
                  return (
                    <tr key={m.month} className="border-b border-border/60 last:border-b-0">
                      <th scope="row" className="px-2 pl-4 py-2 text-left font-normal">
                        <Link prefetch={false} href={`/monthly/${m.month}`} className={LINK_CLASS}>
                          {monthLabel(m.month)}
                        </Link>
                        {m.partial && <span className="text-text-tertiary"> · to date</span>}
                      </th>
                      <td className="px-2 py-2 text-right text-text-secondary">{m.count.toLocaleString("en-US")}</td>
                      <td className={`px-2 py-2 text-right ${toneClass(m.mean)}`}>{formatScore(m.mean)}</td>
                      <td className="px-2 pr-4 py-2 text-right">
                        {eq === null ? <span className="text-text-tertiary">—</span> : <span className={toneClass(eq)}>{formatScore(eq)}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {outletRows.length > 0 && (
          <section className="animate-in delay-3">
            <SectionLabel>By outlet</SectionLabel>
            <SectionHeading>
              {pairLabels[1] ? `Every outlet, ${pairLabels[0]} against ${pairLabels[1]}` : `Every outlet in ${label}`}
            </SectionHeading>
            {slopeRows.length > 1 && (
              <>
                <p className="text-sm text-text-secondary leading-relaxed mb-5">
                  Each line runs from an outlet&rsquo;s {pairLabels[0]} average to its {pairLabels[1]} average;
                  red lines fell, green lines rose.
                  {y.comparable && y.outlets && y.outlets.compared > 0 && (
                    <>
                      {" "}{y.outlets.lower} of {y.outlets.compared} outlets were lower in {label} than in {year - 1}.
                    </>
                  )}
                </p>
                <div className="rounded-xl border border-border bg-card card-glow px-3 py-4 sm:px-5 mb-4">
                  <SlopeChart rows={slopeRows} leftLabel={pairLabels[0]} rightLabel={pairLabels[1]} />
                </div>
              </>
            )}
            <OutletTable rows={outletRows} leftLabel={pairLabels[0]} rightLabel={pairLabels[1]} />
            <p className="mt-3 text-[11px] font-mono text-text-tertiary leading-relaxed">
              Outlets with at least {EQUAL_WEIGHT_MIN_HEADLINES} headlines in {label}; a dash means fewer than that
              in the other year. The small number beside each score is the outlet&rsquo;s headline count. A low score
              reflects which AI stories an outlet covers and how its headlines frame them, not the quality of its
              journalism. See the <Link href="/leaderboard" className={LINK_CLASS}>leaderboard</Link> for other
              ranges.
            </p>
          </section>
        )}

        {events.length > 0 && (
          <section className="animate-in delay-4">
            <SectionLabel>Notable days</SectionLabel>
            <SectionHeading>The days that moved the index</SectionHeading>
            <p className="text-sm text-text-secondary leading-relaxed mb-5">
              Hand-labelled days where the index swung sharply from the day before (▲ up, ▼ down), with the
              stories that drove it. Each links to that day&rsquo;s full reading.
            </p>
            <ul className="space-y-2">
              {events.map((e) => {
                return (
                  <li
                    key={e.date}
                    className={`rounded-lg border px-4 py-3 ${
                      e.direction === "up" ? "bg-positive/5 border-positive/30" : "bg-negative/5 border-negative/30"
                    }`}
                  >
                    <Link prefetch={false} href={`/day/${e.date}`} className="group block">
                      <span
                        className={`font-mono text-[11px] uppercase tracking-[0.18em] ${
                          e.direction === "up" ? "text-positive" : "text-negative"
                        }`}
                      >
                        {e.direction === "up" ? "▲" : "▼"} {shortDate(e.date)} &middot; {e.label}
                      </span>
                      <span className="block mt-1 text-sm text-text-secondary group-hover:text-text-primary transition-colors">
                        {e.blurb}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {(topPositive.length > 0 || topNegative.length > 0) && (
          <section className="animate-in delay-4 space-y-8">
            <div>
              <SectionLabel>Headlines</SectionLabel>
              <SectionHeading>The year&rsquo;s strongest readings</SectionHeading>
              <p className="text-sm text-text-secondary leading-relaxed">
                The highest- and lowest-scored headlines of {label}, with the scorer&rsquo;s one-line reason. Ties
                go to the most recent.
              </p>
            </div>
            {topPositive.length > 0 && (
              <div>
                <h3 className="text-xs font-mono uppercase tracking-[0.18em] text-text-secondary mb-2">Most positive</h3>
                <HeadlineList headlines={topPositive} showDate />
              </div>
            )}
            {topNegative.length > 0 && (
              <div>
                <h3 className="text-xs font-mono uppercase tracking-[0.18em] text-text-secondary mb-2">Most negative</h3>
                <HeadlineList headlines={topNegative} showDate />
              </div>
            )}
          </section>
        )}

        <section className="animate-in delay-5 rounded-xl border border-border bg-card px-5 py-5 sm:px-6 space-y-3 text-sm text-text-secondary leading-relaxed">
          <SectionLabel>Methods</SectionLabel>
          <p>
            {SCORER_NAME} scores each AI headline from {ACTIVE_SOURCE_COUNT} outlets for its stance toward AI, from −1
            (critical) to +1 (positive); stories it judges not to be about AI are left out. Scores within 0.05 of
            zero count as neutral. Unless a number says otherwise it is headline-weighted, so outlets that publish
            more about AI move it more; the equal-weight figures above remove that effect.
            {named.length > 0 && ` Outlets are named in the prose only with ${MIN_HEADLINES_FOR_YEAR_SOURCE} or more headlines in the year.`}
          </p>
          <p>
            {partial
              ? `${year} is still in progress: everything here runs through ${longDate(through)}, the last complete day, and will move as the year fills in.`
              : `The figures cover January 1 to December 31, ${year}.`}{" "}
            Full details are on the <Link href="/methodology" className={LINK_CLASS}>methodology</Link> page; every
            headline and its score is in the <Link href="/data" className={LINK_CLASS}>public dataset</Link>.
          </p>
        </section>

        <section className="animate-in delay-5">
          <SectionLabel>How to cite</SectionLabel>
          <p className="rounded-xl border border-border bg-surface-alt/60 px-4 py-3 text-xs font-mono text-text-secondary leading-relaxed break-words">
            {SITE_NAME}, &ldquo;{citeTitle}&rdquo;, data through {longDate(through)}. {SITE_HOST}
            {path}
          </p>
          <p className="mt-2 text-[11px] font-mono text-text-tertiary">
            When quoting a number, give the date range it covers{partial ? " — this page updates daily" : ""}.
          </p>
        </section>

        <PrevNext
          prev={prev ? { href: `/year/${year - 1}`, label: String(year - 1) } : null}
          next={y.hasNext ? { href: `/year/${year + 1}`, label: String(year + 1) } : null}
        />
      </article>

      <MethodologyFooter
        totalHeadlines={totalHeadlines}
        daysTracked={dailyScores.length}
        firstDate={dailyScores[0]?.date ?? ""}
        lastDate={dailyScores[dailyScores.length - 1]?.date ?? ""}
      />
    </main>
  );
}
