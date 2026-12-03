import type { Metadata } from "next";
import Link from "next/link";
import { getDailyScores } from "@/lib/data";
import { LeaderboardView } from "@/components/LeaderboardView";
import {
  COMPARE_DAYS,
  LEAD_RANGE_DAYS,
  compareWindows,
  computeLeaderboards,
  leaderboardSummary,
  rangeLabel,
  windowBounds,
  type WindowComparison,
} from "@/lib/leaderboard";
import { formatScore, longDate, toneClass } from "@/lib/format";
import { MIN_HEADLINES_FOR_MONTH_SOURCE } from "@/lib/recaps";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { SITE_URL, SCORER_NAME } from "@/lib/site";
import { utcToday } from "@/lib/api";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import {
  Breadcrumbs,
  JsonLd,
  LINK_CLASS,
  SectionHeading,
  SectionLabel,
  breadcrumbJsonLd,
  type Crumb,
} from "@/components/content";

export const revalidate = 21600;

const TITLE = "Which News Outlets Are Most Critical of AI? Outlet Rankings";
const H1 = "Which news outlets are most critical of AI?";
const FALLBACK_DESCRIPTION = `How ${ACTIVE_SOURCE_COUNT} major news outlets rank on sentiment toward AI, from most positive to most critical, based on every AI headline they publish.`;

// Collection eras, from data/export/headlines.csv (backfill rows carry
// second-precision timestamps, RSS ingest rows microsecond ones): live RSS
// ingest starts 2026-03-25; the backfill's last rows are dated 2026-04-22.
const RSS_SINCE = "2026-03-25";
const BACKFILL_UNTIL = "2026-04-22";

/**
 * Complete days only: today's UTC row is still filling in, and every number on
 * this page (ranking, lead sentence, 90-day comparison, metadata) is quoted as
 * of its last date.
 */
function completeDays<T extends { date: string }>(rows: T[]): T[] {
  const today = utcToday();
  return rows.filter((d) => d.date < today);
}

const CRUMBS: Crumb[] =[{ label: "Dashboard", href: "/" }, { label: "Leaderboard" }];

export async function generateMetadata(): Promise<Metadata> {
  const dailyScores = completeDays(await getDailyScores());
  const boards = computeLeaderboards(dailyScores);
  const bounds = windowBounds(dailyScores, LEAD_RANGE_DAYS);
  const summary = bounds
    ? leaderboardSummary(boards[LEAD_RANGE_DAYS] ?? [], bounds, null)
    : null;
  const description = summary?.description ?? FALLBACK_DESCRIPTION;

  // Hand-rolled share metadata: the root layout's openGraph/twitter blocks
  // carry the homepage's title, so this page sets both in full. The images
  // come from ./opengraph-image.tsx and ./twitter-image.tsx.
  return {
    title: { absolute: TITLE },
    description,
    alternates: { canonical: "/leaderboard" },
    openGraph: {
      title: TITLE,
      description,
      url: "/leaderboard",
      siteName: "AI Sentiment Index",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: TITLE,
      description,
    },
  };
}

/** Last 90 days against the 90 before, per outlet. Server-rendered, no JS. */
function ComparisonTable({ comparison }: { comparison: WindowComparison }) {
  const { recent, prior, rows } = comparison;
  const th = "px-2 py-3 font-normal text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary";
  const cell = (r: { mean: number; count: number } | null) =>
    r ? (
      <>
        <span className={toneClass(r.mean)}>{formatScore(r.mean)}</span>{" "}
        <span className="block sm:inline text-[10px] text-text-tertiary">{r.count.toLocaleString("en-US")}</span>
      </>
    ) : (
      <span className="text-text-tertiary">—</span>
    );
  const change = (a: { mean: number; count: number } | null, b: { mean: number; count: number } | null) =>
    a && b && a.count >= MIN_HEADLINES_FOR_MONTH_SOURCE && b.count >= MIN_HEADLINES_FOR_MONTH_SOURCE
      ? formatScore(a.mean - b.mean)
      : "—";

  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-x-auto">
      <table className="w-full text-xs font-mono tabular-nums">
        <caption className="sr-only">
          Average sentiment toward AI per outlet in the last {COMPARE_DAYS} days and the {COMPARE_DAYS} days
          before, with headline counts and the change between them.
        </caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${th} pl-4 text-left`}>Outlet</th>
            <th scope="col" className={`${th} text-right`}>
              Prior {COMPARE_DAYS} days
              <span className="block normal-case tracking-normal text-[10px]">{rangeLabel(prior.since, prior.until)}</span>
            </th>
            <th scope="col" className={`${th} text-right`}>
              Last {COMPARE_DAYS} days
              <span className="block normal-case tracking-normal text-[10px]">{rangeLabel(recent.since, recent.until)}</span>
            </th>
            <th scope="col" className={`${th} pr-4 text-right`}>Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.source} className="border-b border-border/60 last:border-b-0">
              <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary whitespace-nowrap">
                {r.source}
              </th>
              <td className="px-2 py-2.5 text-right whitespace-nowrap">{cell(r.prior)}</td>
              <td className="px-2 py-2.5 text-right whitespace-nowrap">{cell(r.recent)}</td>
              <td className="px-2 pr-4 py-2.5 text-right text-text-secondary">{change(r.recent, r.prior)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-border">
          <tr>
            <th scope="row" className="px-2 pl-4 py-3 text-left font-normal text-text-primary">All outlets</th>
            <td className="px-2 py-3 text-right whitespace-nowrap">{cell(prior)}</td>
            <td className="px-2 py-3 text-right whitespace-nowrap">{cell(recent)}</td>
            <td className="px-2 pr-4 py-3 text-right text-text-secondary">{formatScore(recent.mean - prior.mean)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default async function LeaderboardPage() {
  const dailyScores = await getDailyScores();
  const totalHeadlines = dailyScores.reduce((sum, d) => sum + d.count, 0);
  const daysTracked = dailyScores.length;
  const firstDate = dailyScores[0]?.date ?? "";
  const lastDate = dailyScores[dailyScores.length - 1]?.date ?? "";

  const complete = completeDays(dailyScores);
  const boards = computeLeaderboards(complete);
  const yearRows = boards[LEAD_RANGE_DAYS] ?? [];
  const bounds = windowBounds(complete, LEAD_RANGE_DAYS);
  const comparison = compareWindows(complete);
  const summary = bounds ? leaderboardSummary(yearRows, bounds, comparison) : null;

  const itemList = bounds && {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `News outlets ranked by average sentiment toward AI, ${longDate(bounds.since)} to ${longDate(bounds.until)}`,
    description:
      "Most positive first. Each score is the mean of the outlet's AI headlines, each scored from −1 (critical of AI) to +1 (positive about AI).",
    url: `${SITE_URL}/leaderboard`,
    itemListOrder: "https://schema.org/ItemListOrderDescending",
    numberOfItems: yearRows.length,
    itemListElement: yearRows.map((r, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: r.source,
      description: `${formatScore(r.mean)} across ${r.count.toLocaleString("en-US")} headlines`,
    })),
  };

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, "/leaderboard")} />
      {itemList && <JsonLd data={itemList} />}
      <SiteHeader
        className="mb-10"
        ownHeading
        tagline={<>Outlet rankings &mdash; average sentiment toward AI, by news outlet.</>}
      />

      <div className="max-w-4xl mx-auto space-y-12">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">{H1}</h1>
          {summary ? (
            <>
              <p className="font-serif text-lg sm:text-xl text-text-primary leading-snug">{summary.lead}</p>
              <p className="text-sm text-text-secondary leading-relaxed">{summary.sentences.join(" ")}</p>
            </>
          ) : (
            <p className="text-sm text-text-secondary leading-relaxed">
              Not enough data yet to rank the outlets.
            </p>
          )}
          <p className="text-xs text-text-secondary leading-relaxed border-l-2 border-accent/60 pl-3">
            <span className="text-text-primary">What this measures:</span> the stance toward AI in each
            outlet&rsquo;s AI headlines, not the quality, accuracy or fairness of its journalism. Headlines
            come from each outlet&rsquo;s public RSS feed, which is a sample of what it publishes rather than
            all of it. Headlines dated before {longDate(RSS_SINCE)} came from a one-time news-search
            backfill instead, and that backfill also supplied some headlines through{" "}
            {longDate(BACKFILL_UNTIL)}
            {bounds && bounds.since <= BACKFILL_UNTIL
              ? ", so the past-year ranking mixes both sources."
              : "."}{" "}
            See the <Link href="/methodology" className={LINK_CLASS}>methodology</Link>.
          </p>
        </header>

        <section aria-labelledby="ranking">
          <SectionLabel>Ranking</SectionLabel>
          <h2 id="ranking" className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            Outlets ranked by average sentiment toward AI
          </h2>
          <p className="text-sm text-text-secondary leading-relaxed mb-5">
            Most positive at the top, most critical at the bottom. The table opens on the past year; the
            buttons re-rank the same outlets over the last week, month, three months, six months or all
            time (back to {firstDate ? longDate(firstDate) : "the first day of data"}). The trend line
            shows how each outlet&rsquo;s average moved across the range, on one scale for every row.
            Select an outlet to see its headlines on the dashboard.
          </p>
          <LeaderboardView leaderboards={boards} />
        </section>

        {comparison && (
          <section aria-labelledby="change">
            <SectionLabel>Change</SectionLabel>
            <h2 id="change" className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
              The last {COMPARE_DAYS} days against the {COMPARE_DAYS} before
            </h2>
            <p className="text-sm text-text-secondary leading-relaxed mb-5">
              Each outlet&rsquo;s average and headline count in two back-to-back {COMPARE_DAYS}-day
              windows. Change is shown only where an outlet has at least {MIN_HEADLINES_FOR_MONTH_SOURCE}{" "}
              headlines in both, so a handful of stories can&rsquo;t pass for a shift. Ordered by the
              latest window, most positive first.
            </p>
            <ComparisonTable comparison={comparison} />
          </section>
        )}

        <section aria-labelledby="how" className="space-y-4">
          <SectionLabel>Method</SectionLabel>
          <SectionHeading>
            <span id="how">How the ranking works</span>
          </SectionHeading>
          <div className="text-sm text-text-secondary leading-relaxed space-y-3">
            <p>
              {SCORER_NAME} reads the title and summary of every AI headline from the{" "}
              {ACTIVE_SOURCE_COUNT} outlets and scores its stance toward AI from −1 (critical) to +1
              (positive). It scores the stance, not the tone of the words: a headline about an AI company
              winning a court case can score positive even though it is full of legal language. Stories the
              model judges not to be about AI at all, such as phone reviews that mention an AI feature, are
              left out. If the model call fails, a simpler word-based scorer fills in for that headline;
              the public dataset records which scorer scored each one.
            </p>
            <p>
              An outlet&rsquo;s score is the plain average of its own headlines in the range, so every
              headline counts the same. The headline count sits next to each score: an outlet with a few
              dozen headlines can swing more than one with thousands. Scores within 0.05 of zero are shown as
              neutral.
            </p>
            <p>
              A low score reflects which AI stories an outlet chooses to cover and how its headlines frame
              them. It is not a measure of bias or quality, and it says nothing about the rest of the
              outlet&rsquo;s coverage.
            </p>
            <p>
              The same rankings are available as JSON at{" "}
              <a href="/api/v1/outlets" className={LINK_CLASS}>/api/v1/outlets</a> (last 30 days, last 365
              days and all time), and every scored headline is in the public dataset described on the{" "}
              <Link href="/data" className={LINK_CLASS}>data page</Link>. The{" "}
              <Link href="/monthly" className={LINK_CLASS}>monthly recaps</Link> rank the outlets month by
              month.
            </p>
          </div>
        </section>
      </div>

      <MethodologyFooter
        totalHeadlines={totalHeadlines}
        daysTracked={daysTracked}
        firstDate={firstDate}
        lastDate={lastDate}
      />
    </main>
  );
}
