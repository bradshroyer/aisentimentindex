import Link from "next/link";
import type { Headline } from "@/lib/types";
import type { MonthSummary, SourceRow } from "@/lib/recaps";
import { MONTHS_SHORT, formatScore, longDate, monthLabel, shortDate, toneClass } from "@/lib/format";
import { LAST_BACKFILL_DAY, RSS_INGEST_START } from "@/lib/stats";

// Presentational pieces shared by the server-rendered content pages
// (/day/[date], /monthly, /monthly/[month], /year/[year], /data). No hooks and no "use
// client" — these render to plain HTML so the pages ship zero extra JS and
// crawlers get the full content.

export const LINK_CLASS =
  "text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2";

export function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-tertiary mb-3">
      {children}
    </p>
  );
}

export function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">{children}</h2>
  );
}

export function Code({ label, children }: { label: string; children: React.ReactNode }) {
  // Focusable so keyboard users can scroll a sample that overflows.
  return (
    <pre
      tabIndex={0}
      role="region"
      aria-label={label}
      className="rounded-lg border border-border bg-surface-alt px-4 py-3 overflow-x-auto text-[12px] leading-relaxed font-mono text-text-primary">
      <code>{children}</code>
    </pre>
  );
}

export function Mono({ children }: { children: React.ReactNode }) {
  return (
    <code className="font-mono text-[0.85em] text-text-primary bg-surface-alt rounded px-1.5 py-0.5 whitespace-nowrap">
      {children}
    </code>
  );
}

export interface Crumb {
  label: string;
  href?: string;
}

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono uppercase tracking-[0.18em] text-text-tertiary">
        {items.map((c, i) => (
          <li key={c.label} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true">/</span>}
            {c.href ? (
              <Link href={c.href} className="hover:text-accent transition-colors">
                {c.label}
              </Link>
            ) : (
              <span className="text-text-secondary" aria-current="page">
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** schema.org BreadcrumbList for the same trail (last item = current page). */
export function breadcrumbJsonLd(siteUrl: string, items: Crumb[], currentPath: string) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.label,
      item: `${siteUrl}${c.href ?? currentPath}`,
    })),
  };
}

/** Inline JSON-LD; `<` is escaped so no value can close the script tag early. */
export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

/** Positive / neutral / negative split as one stacked bar with its counts. */
export function DistributionBar({
  pos,
  neu,
  neg,
  countLabel,
}: {
  pos: number;
  neu: number;
  neg: number;
  countLabel: string;
}) {
  const total = pos + neu + neg || 1;
  const pct = (n: number) => `${(n / total) * 100}%`;
  return (
    <div>
      <div
        className="flex h-1.5 rounded-sm overflow-hidden bg-surface-alt"
        role="img"
        aria-label={`${pos} positive, ${neu} neutral, ${neg} negative`}
      >
        {pos > 0 && <div className="bg-positive" style={{ width: pct(pos) }} />}
        {neu > 0 && <div className="bg-neutral/40" style={{ width: pct(neu) }} />}
        {neg > 0 && <div className="bg-negative" style={{ width: pct(neg) }} />}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums">
        <span className="text-text-secondary">{countLabel}</span>
        <span className="text-positive">{pos.toLocaleString("en-US")} pos</span>
        <span className="text-neutral">{neu.toLocaleString("en-US")} neu</span>
        <span className="text-negative">{neg.toLocaleString("en-US")} neg</span>
      </div>
    </div>
  );
}

/**
 * Per-outlet means as bars diverging from zero. `previous` (same outlets, the
 * prior period) adds a change column. Bars share one scale: ±0.8 fills a half.
 */
export function SourceTable({
  rows,
  previous,
  changeLabel,
}: {
  rows: SourceRow[];
  previous?: SourceRow[];
  changeLabel?: string;
}) {
  const prev = new Map((previous ?? []).map((r) => [r.source, r]));
  const showChange = previous !== undefined;
  const grid = showChange
    ? "grid-cols-[minmax(0,9rem)_1fr_5ch_6ch]"
    : "grid-cols-[minmax(0,9rem)_1fr_6ch]";

  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-hidden">
      <div
        className={`grid ${grid} gap-3 px-4 py-3 border-b border-border text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary`}
      >
        <span>Outlet</span>
        <span className="flex items-center justify-between normal-case tracking-normal text-[9px]">
          <span>critical</span>
          <span>0</span>
          <span>positive</span>
        </span>
        {showChange && <span className="text-right">{changeLabel ?? "Chg"}</span>}
        <span className="text-right">Score</span>
      </div>
      <ul>
        {rows.map((r) => {
          const barPct = Math.min(Math.abs(r.mean) / 0.8, 1) * 50;
          const p = prev.get(r.source);
          const delta = p ? r.mean - p.mean : null;
          return (
            <li
              key={r.source}
              className={`grid ${grid} gap-3 items-center px-4 py-2.5 border-b border-border last:border-b-0 text-xs font-mono`}
            >
              <span className="flex items-baseline gap-1.5 min-w-0">
                <span className="truncate text-text-primary">{r.source}</span>
                <span className="tabular-nums text-[10px] text-text-tertiary shrink-0">
                  {r.count}
                </span>
              </span>
              <span className="relative h-4" aria-hidden="true">
                <span className="absolute left-1/2 top-0 bottom-0 w-px bg-border" />
                <span
                  className={`absolute top-1 bottom-1 ${
                    r.mean >= 0
                      ? "left-1/2 bg-positive/60 rounded-r-sm"
                      : "right-1/2 bg-negative/60 rounded-l-sm"
                  }`}
                  style={{ width: `${barPct}%` }}
                />
              </span>
              {showChange && (
                <span className="text-right tabular-nums text-text-tertiary">
                  {delta === null ? "—" : formatScore(delta)}
                </span>
              )}
              <span className={`text-right tabular-nums ${toneClass(r.mean)}`}>
                {formatScore(r.mean)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Scored headlines as a list: score, linked title, outlet (and date). When a
 * headline carries a `rationale` (only the per-day fetch asks for it), the
 * scorer's one-line reason sits between the title and the outlet; rows
 * without one render exactly as before.
 */
export function HeadlineList({
  headlines,
  showDate = false,
}: {
  headlines: Headline[];
  showDate?: boolean;
}) {
  return (
    <ul className="rounded-xl border border-border bg-card card-glow overflow-hidden">
      {headlines.map((h) => (
        <li
          key={h.id}
          className="flex items-start gap-3 px-4 py-3 border-b border-border/60 last:border-b-0"
        >
          <span
            className={`w-[5ch] shrink-0 text-xs font-mono tabular-nums mt-0.5 ${toneClass(h.score)}`}
          >
            {formatScore(h.score)}
          </span>
          <span className="min-w-0">
            {h.url ? (
              <a
                href={h.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-text-primary hover:text-accent hover:underline leading-snug"
              >
                {h.title}
              </a>
            ) : (
              <span className="text-sm text-text-primary leading-snug">{h.title}</span>
            )}
            <Rationale text={h.rationale} />
            <span className="block text-[11px] font-mono text-text-tertiary mt-0.5">
              {h.source}
              {showDate && (
                <>
                  {" · "}
                  <Link prefetch={false} href={`/day/${h.date}`} className="hover:text-accent transition-colors">
                    {shortDate(h.date)}
                  </Link>
                </>
              )}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The scorer's one-line reason; renders nothing unless it is a non-empty string. */
function Rationale({ text }: { text?: string | null }) {
  const reason = typeof text === "string" ? text.trim() : "";
  if (!reason) return null;
  return (
    <span className="block text-xs text-text-secondary leading-snug mt-1">{reason}</span>
  );
}

/** Previous / next links at the foot of a day or month page. */
export function PrevNext({
  prev,
  next,
}: {
  prev: { href: string; label: string } | null;
  next: { href: string; label: string } | null;
}) {
  const cls =
    "text-[11px] font-mono uppercase tracking-[0.18em] text-text-secondary hover:text-accent transition-colors";
  return (
    <nav
      aria-label="Adjacent periods"
      className="flex items-center justify-between gap-4 pt-6 border-t border-border/70"
    >
      {prev ? (
        <Link prefetch={false} href={prev.href} className={cls} rel="prev">
          &larr; {prev.label}
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link prefetch={false} href={next.href} className={cls} rel="next">
          {next.label} &rarr;
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

/** Background tint for a score: hue by sign, strength by magnitude. */
export function scoreTint(mean: number): string {
  const strength = Math.round(10 + Math.min(Math.abs(mean) / 0.5, 1) * 45);
  if (Math.abs(mean) <= 0.05) return "color-mix(in srgb, var(--color-neutral) 14%, transparent)";
  const token = mean > 0 ? "var(--color-positive)" : "var(--color-negative)";
  return `color-mix(in srgb, ${token} ${strength}%, transparent)`;
}

/**
 * Months as bars diverging from zero, oldest → newest, each linking to its
 * recap. Plain links and CSS — no chart library — so it renders in the static
 * HTML. `marks` (month → value) adds a short tick per month on the same
 * scale: the year page uses it for the equal-weight-by-outlet mean.
 */
export function MonthBars({
  months,
  marks,
}: {
  months: Pick<MonthSummary, "month" | "mean" | "count" | "partial">[];
  marks?: Record<string, number | null>;
}) {
  const markValues = Object.values(marks ?? {}).filter((v): v is number => v !== null);
  const maxAbs = Math.max(0.1, ...months.map((m) => Math.abs(m.mean)), ...markValues.map(Math.abs)) * 1.1;
  const spansYears = months.length > 0 && months[0].month.slice(0, 4) !== months[months.length - 1].month.slice(0, 4);
  return (
    <div className="rounded-xl border border-border bg-card card-glow px-3 pt-4 pb-3 sm:px-5">
      <div className="relative flex items-stretch gap-[3px] sm:gap-1.5 h-36">
        <span className="absolute left-0 right-0 top-1/2 h-px bg-chart-zero" aria-hidden="true" />
        {months.map((m) => {
          const pct = (Math.abs(m.mean) / maxAbs) * 50;
          const mark = marks?.[m.month];
          return (
            <Link prefetch={false}
              key={m.month}
              href={`/monthly/${m.month}`}
              title={`${monthLabel(m.month)}: ${formatScore(m.mean)} across ${m.count.toLocaleString("en-US")} headlines`}
              aria-label={`${monthLabel(m.month)}: ${formatScore(m.mean)}`}
              className="group relative flex-1 min-w-0"
            >
              <span
                className={`absolute inset-x-0 transition-opacity group-hover:opacity-100 ${
                  m.mean >= 0
                    ? "bottom-1/2 bg-positive rounded-t-sm"
                    : "top-1/2 bg-negative rounded-b-sm"
                } ${m.partial ? "opacity-40" : "opacity-70"}`}
                style={{ height: `${Math.max(pct, 1)}%` }}
              />
              {mark !== undefined && mark !== null && (
                <span
                  className="absolute -inset-x-px h-0.5 rounded-full bg-text-primary"
                  style={{ top: `calc(${50 - (mark / maxAbs) * 50}% - 1px)` }}
                  aria-hidden="true"
                />
              )}
            </Link>
          );
        })}
      </div>
      <div className="flex gap-[3px] sm:gap-1.5 mt-2" aria-hidden="true">
        {months.map((m) => {
          const mm = parseInt(m.month.slice(5), 10);
          return (
            <span
              key={m.month}
              className="flex-1 min-w-0 text-center text-[9px] font-mono text-text-tertiary overflow-hidden"
            >
              {spansYears && mm === 1 ? `’${m.month.slice(2, 4)}` : spansYears ? MONTHS_SHORT[mm][0] : MONTHS_SHORT[mm]}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One line on how a day's or month's headlines were collected, for periods
 * that touch the backfill (see /methodology#collection-eras). Renders
 * nothing for periods collected entirely by live RSS.
 */
export function EraNote({ from, to, unit = "month" }: { from: string; to: string; unit?: "day" | "month" }) {
  if (from > LAST_BACKFILL_DAY) return null;
  const eras = (
    <Link href="/methodology#collection-eras" className={LINK_CLASS}>
      collection eras
    </Link>
  );
  return (
    <p className="text-xs text-text-secondary leading-relaxed border-l-2 border-accent/60 pl-3">
      {to < RSS_INGEST_START ? (
        <>
          Headlines dated before {longDate(RSS_INGEST_START)}{" "}are almost all from a backfill, collected
          after the fact in March and April 2026 from a news-search API (NewsAPI.ai) rather than live from the
          outlets&rsquo; RSS feeds. See {eras}.
        </>
      ) : (
        <>
          This {unit} mixes two collection methods: a news-search backfill (NewsAPI.ai), which supplied
          headlines dated through {longDate(LAST_BACKFILL_DAY)}, and live RSS collection, which began on{" "}
          {longDate(RSS_INGEST_START)}. See {eras}.
        </>
      )}
    </p>
  );
}
