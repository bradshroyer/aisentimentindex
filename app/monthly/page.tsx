import type { Metadata } from "next";
import Link from "next/link";
import { getDailyScores } from "@/lib/data";
import { SPIKE_ANNOTATIONS } from "@/lib/annotations";
import {
  formatScore,
  longDate,
  monthLabel,
  shortDate,
  toneClass,
} from "@/lib/format";
import { aggregate, summarizeMonths, type MonthSummary } from "@/lib/recaps";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { SITE_URL, pageMeta } from "@/lib/site";
import { publishedNotes } from "@/lib/weekly";
import { lastCompleteDay, utcToday } from "@/lib/api";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import {
  Breadcrumbs,
  JsonLd,
  LINK_CLASS,
  MonthBars,
  SectionHeading,
  SectionLabel,
  breadcrumbJsonLd,
  type Crumb,
} from "@/components/content";

export const revalidate = 21600;

const DESCRIPTION = `Month-by-month recaps of how ${ACTIVE_SOURCE_COUNT} major news outlets covered AI: the monthly sentiment score, the days that moved it, outlet rankings, and the headlines behind the number.`;

export const metadata: Metadata = pageMeta({
  title: "Monthly recaps: how the media covered AI",
  description: DESCRIPTION,
  path: "/monthly",
});

const CRUMBS: Crumb[] = [{ label: "Dashboard", href: "/" }, { label: "Monthly" }];

export default async function MonthlyIndexPage() {
  const dailyScores = await getDailyScores();
  const months = summarizeMonths(dailyScores);
  const newestFirst = [...months].reverse();
  const overall = aggregate(dailyScores);

  const complete = months.filter((m) => !m.partial);
  // /year/<y> covers complete days only, so a year whose only data is today's
  // partial row (Jan 1 UTC) has no page yet: don't link to it.
  const through = lastCompleteDay(dailyScores, utcToday())?.date ?? "";
  const years = [...new Set(months.map((m) => m.month.slice(0, 4)))].filter(
    (y) => `${y}-01-01` <= through
  );
  let high: MonthSummary | null = null;
  let low: MonthSummary | null = null;
  for (const m of complete) {
    if (!high || m.mean > high.mean) high = m;
    if (!low || m.mean < low.mean) low = m;
  }

  const events = [...SPIKE_ANNOTATIONS].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, "/monthly")} />
      <SiteHeader
        className="mb-10"
        ownHeading
        tagline={<>Monthly recaps &mdash; the index, one month at a time.</>}
      />

      <div className="max-w-3xl mx-auto space-y-12">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">
            Monthly recaps: how the media covered AI
          </h1>
          {months.length > 0 && (
            <p className="text-sm text-text-secondary leading-relaxed">
              Since {longDate(dailyScores[0].date)}, the index has scored{" "}
              {overall.count.toLocaleString("en-US")} headlines about AI from{" "}
              {ACTIVE_SOURCE_COUNT} outlets, averaging{" "}
              <span className={toneClass(overall.mean)}>{formatScore(overall.mean)}</span>{" "}
              on a −1 to +1 scale.
              {high && low && high.month !== low.month && (
                <>
                  {" "}The most positive full month was{" "}
                  <Link prefetch={false} href={`/monthly/${high.month}`} className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2">
                    {monthLabel(high.month)}
                  </Link>{" "}
                  ({formatScore(high.mean)}); the most critical was{" "}
                  <Link prefetch={false} href={`/monthly/${low.month}`} className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2">
                    {monthLabel(low.month)}
                  </Link>{" "}
                  ({formatScore(low.mean)}).
                </>
              )}
            </p>
          )}
          <p className="text-sm text-text-secondary leading-relaxed">
            Year by year:{" "}
            {years.map((y, i) => (
              <span key={y}>
                {i > 0 && " · "}
                <Link prefetch={false} href={`/year/${y}`} className={LINK_CLASS}>
                  {y} in review
                </Link>
              </span>
            ))}
            . The headline numbers are on{" "}
            <Link href="/findings" className={LINK_CLASS}>
              findings
            </Link>
            {publishedNotes().length > 0 && (
              <>
                , and the{" "}
                <Link href="/weekly" className={LINK_CLASS}>
                  weekly notes
                </Link>{" "}
                go through recent weeks story by story
              </>
            )}
            . Headlines dated before late March 2026 come from a news-search backfill rather than live RSS;
            see{" "}
            <Link href="/methodology#collection-eras" className={LINK_CLASS}>
              collection eras
            </Link>
            .
          </p>
        </header>

        {months.length > 1 && (
          <section className="animate-in delay-1">
            <SectionLabel>Every month</SectionLabel>
            <MonthBars months={months} />
          </section>
        )}

        <section className="animate-in delay-2">
          <SectionLabel>Recaps</SectionLabel>
          <SectionHeading>Month by month</SectionHeading>
          <div className="rounded-xl border border-border bg-card card-glow overflow-hidden">
            <div className="grid grid-cols-[1fr_7ch_6ch] sm:grid-cols-[1fr_10ch_7ch_6ch] gap-3 px-4 py-3 border-b border-border text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary">
              <span>Month</span>
              <span className="hidden sm:block text-right">Headlines</span>
              <span className="text-right">Chg</span>
              <span className="text-right">Score</span>
            </div>
            <ul>
              {newestFirst.map((m, i) => {
                const prev = newestFirst[i + 1] ?? null;
                const delta = prev ? m.mean - prev.mean : null;
                return (
                  <li key={m.month}>
                    <Link prefetch={false}
                      href={`/monthly/${m.month}`}
                      className="grid grid-cols-[1fr_7ch_6ch] sm:grid-cols-[1fr_10ch_7ch_6ch] gap-3 items-center px-4 py-3 border-b border-border last:border-b-0 text-xs font-mono hover:bg-surface-alt/60 transition-colors group"
                    >
                      <span className="text-text-primary group-hover:text-accent transition-colors truncate">
                        {monthLabel(m.month)}
                        {m.partial && (
                          <span className="text-text-tertiary"> · to date</span>
                        )}
                      </span>
                      <span className="hidden sm:block text-right tabular-nums text-text-secondary">
                        {m.count.toLocaleString("en-US")}
                      </span>
                      <span className="text-right tabular-nums text-text-tertiary">
                        {delta === null ? "—" : formatScore(delta)}
                      </span>
                      <span className={`text-right tabular-nums ${toneClass(m.mean)}`}>
                        {formatScore(m.mean)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {events.length > 0 && (
          <section className="animate-in delay-3">
            <SectionLabel>Notable days</SectionLabel>
            <SectionHeading>The biggest swings, explained</SectionHeading>
            <p className="text-sm text-text-secondary leading-relaxed mb-5">
              Hand-labelled days where the index moved sharply, with the
              stories that drove it. Each links to that day&rsquo;s full
              reading.
            </p>
            <ul className="space-y-2">
              {events.map((e) => (
                <li
                  key={e.date}
                  className={`rounded-lg border px-4 py-3 ${
                    e.direction === "up"
                      ? "bg-positive/5 border-positive/30"
                      : "bg-negative/5 border-negative/30"
                  }`}
                >
                  <Link prefetch={false} href={`/day/${e.date}`} className="group block">
                    <span
                      className={`font-mono text-[11px] uppercase tracking-[0.18em] ${
                        e.direction === "up" ? "text-positive" : "text-negative"
                      }`}
                    >
                      {e.direction === "up" ? "▲" : "▼"} {shortDate(e.date, true)} &middot; {e.label}
                    </span>
                    <span className="block mt-1 text-sm text-text-secondary group-hover:text-text-primary transition-colors">
                      {e.blurb}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <MethodologyFooter
        totalHeadlines={overall.count}
        daysTracked={dailyScores.length}
        firstDate={dailyScores[0]?.date ?? ""}
        lastDate={dailyScores[dailyScores.length - 1]?.date ?? ""}
      />
    </main>
  );
}
