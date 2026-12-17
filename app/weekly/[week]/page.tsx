import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { longDate, monthLabel, shortDate, toneClass } from "@/lib/format";
import { metaDescription } from "@/lib/recaps";
import { ORG, SITE_NAME, SITE_URL, pageMeta } from "@/lib/site";
import {
  citedHeadlines,
  getNote,
  noteMonths,
  pickedHeadlines,
  visibleNotes,
  weekName,
  type WeeklyFacts,
  type WeeklyNote,
} from "@/lib/weekly";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import {
  Breadcrumbs,
  DistributionBar,
  JsonLd,
  LINK_CLASS,
  PrevNext,
  SectionHeading,
  SectionLabel,
  breadcrumbJsonLd,
  type Crumb,
} from "@/components/content";

// One page per weekly note, rendered from the note's JSON record in
// data/weekly/ (lib/weekly.ts), never from the .md beside it. Every page is
// built at build time from local files: no database query, and a week
// without a published note is a real 404.
//
// What is left out on purpose: the record's DRAFT label, the review's notes
// for the editor, its failures, attempts and provenance (except the
// day its facts were fetched, shown as "Figures as of ...").
export const dynamicParams = false;

export function generateStaticParams() {
  return visibleNotes().map((n) => ({ week: n.week }));
}

type Props = { params: Promise<{ week: string }> };

function pageTitle(note: WeeklyNote): string {
  return `${note.title} (${note.label})`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { week } = await params;
  const note = getNote(week);
  if (!note) return { title: "Week not found" };
  return {
    ...pageMeta({
      title: pageTitle(note),
      description: metaDescription([note.dek]),
      path: `/weekly/${week}`,
      image: `/weekly/${week}/opengraph-image`,
      type: "article",
    }),
    // Only a local preview can render an unpublished note.
    ...(note.published ? {} : { robots: { index: false, follow: false } }),
  };
}

/** A bar from the zero line, as in the outlet tables elsewhere on the site. */
function DivergingBar({ mean, full }: { mean: number; full: number }) {
  const pct = Math.min(Math.abs(mean) / full, 1) * 50;
  return (
    <span className="relative h-4" aria-hidden="true">
      <span className="absolute left-1/2 top-0 bottom-0 w-px bg-border" />
      <span
        className={`absolute top-1 bottom-1 ${
          mean >= 0 ? "left-1/2 bg-positive/60 rounded-r-sm" : "right-1/2 bg-negative/60 rounded-l-sm"
        }`}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}

// At phone width the bar column is narrower than the three words, so only the zero stays.
const BAR_LEGEND = (
  <span className="flex items-center justify-center sm:justify-between normal-case tracking-normal text-[9px]">
    <span className="hidden sm:inline">critical</span>
    <span>0</span>
    <span className="hidden sm:inline">positive</span>
  </span>
);

const TABLE_HEAD =
  "gap-3 px-4 py-3 border-b border-border text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary";

/** The seven days, each linking to its day page. */
function DayTable({ facts }: { facts: WeeklyFacts }) {
  const grid = "grid grid-cols-[minmax(0,8.5rem)_1fr_4ch_6ch]";
  const row = `${grid} gap-3 items-center px-4 py-2.5 border-b border-border last:border-b-0 text-xs font-mono`;
  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-hidden">
      <div className={`${grid} ${TABLE_HEAD}`}>
        <span>Day</span>
        {BAR_LEGEND}
        <abbr title="Headlines" className="text-right no-underline">
          N
        </abbr>
        <span className="text-right">Score</span>
      </div>
      <ul role="list">
        {facts.days.map((d) => {
          const cells = (
            <>
              <span className="min-w-0 truncate">
                <span className="text-text-primary group-hover:text-accent transition-colors">{d.label}</span>
                {d.low_volume && <span className="text-[10px] text-text-tertiary"> &middot; thin</span>}
              </span>
              {d.mean === null ? <span /> : <DivergingBar mean={d.mean} full={0.5} />}
              <span className="text-right tabular-nums text-text-secondary">{d.count}</span>
              <span className={`text-right tabular-nums ${d.mean === null ? "text-text-tertiary" : toneClass(d.mean)}`}>
                {d.mean_display ?? "—"}
              </span>
            </>
          );
          return (
            <li key={d.date}>
              {d.count > 0 ? (
                <Link
                  prefetch={false}
                  href={`/day/${d.date}`}
                  title={`${longDate(d.date)}: ${d.mean_display} across ${d.count} headlines`}
                  className={`group ${row} hover:bg-surface-alt/60 transition-colors`}
                >
                  {cells}
                </Link>
              ) : (
                <span className={row}>{cells}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Outlets, most positive first, with the prior week where there is one.
 * Uses the record's display strings: its changes are computed from the two
 * displayed values, so a row never shows "+0.07 after +0.11" beside "−0.05".
 */
function OutletTable({ facts }: { facts: WeeklyFacts }) {
  const hasPrior = facts.outlets.some((o) => o.prior_mean_display);
  const grid = hasPrior
    ? "grid grid-cols-[minmax(0,9rem)_1fr_5ch_6ch] sm:grid-cols-[minmax(0,10rem)_1fr_6ch_6ch_6ch]"
    : "grid grid-cols-[minmax(0,9rem)_1fr_6ch]";
  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-hidden">
      <div className={`${grid} ${TABLE_HEAD}`}>
        <span>Outlet</span>
        {BAR_LEGEND}
        {hasPrior && <span className="hidden sm:block text-right">Prior</span>}
        {hasPrior && <span className="text-right">Chg</span>}
        <span className="text-right">Score</span>
      </div>
      <ul role="list">
        {facts.outlets.map((o) => (
          <li
            key={o.source}
            className={`${grid} gap-3 items-center px-4 py-2.5 border-b border-border last:border-b-0 text-xs font-mono`}
          >
            <span className="flex items-baseline gap-1.5 min-w-0">
              <span className="truncate text-text-primary">{o.source}</span>
              <span className="tabular-nums text-[10px] text-text-tertiary shrink-0">{o.count}</span>
            </span>
            <DivergingBar mean={o.mean} full={0.8} />
            {hasPrior && (
              <span className="hidden sm:block text-right tabular-nums text-text-tertiary">
                {o.prior_mean_display ?? "—"}
              </span>
            )}
            {hasPrior && (
              <span className="text-right tabular-nums text-text-tertiary">{o.delta_display ?? "—"}</span>
            )}
            <span className={`text-right tabular-nums ${toneClass(o.mean)}`}>{o.mean_display}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** How the week compares with the one before, beside the big number. */
function Change({ facts, priorHref }: { facts: WeeklyFacts; priorHref: string | null }) {
  const { change, prior_week: prior } = facts;
  if (change.delta_display === undefined || change.delta === undefined || !prior.mean_display) {
    return (
      <span className="text-xs font-mono text-text-tertiary max-w-[34ch] leading-relaxed">
        No week-before comparison: this is the first week collected from RSS feeds alone (
        <Link href="/methodology#collection-eras" className={LINK_CLASS}>
          collection eras
        </Link>
        ).
      </span>
    );
  }
  const priorNumber = parseInt(prior.week.slice(6), 10);
  const priorName = priorHref ? (
    <Link prefetch={false} href={priorHref} className="underline decoration-border underline-offset-2 hover:text-accent transition-colors">
      week {priorNumber}
    </Link>
  ) : (
    <>week {priorNumber}</>
  );
  return (
    <span className={`text-sm font-mono tabular-nums ${toneClass(change.delta)}`}>
      {change.direction === "flat" ? (
        <>flat ({change.delta_display})</>
      ) : (
        <>
          {change.direction === "up" ? "▲" : "▼"} {change.magnitude_display}
        </>
      )}
      <span className="text-text-tertiary">
        {" "}
        vs {prior.mean_display} in {priorName}
      </span>
    </span>
  );
}

function ScoredHeadline({
  score,
  scoreDisplay,
  title,
  url,
  source,
  date,
  children,
}: {
  score: number;
  scoreDisplay: string;
  title: string;
  url: string;
  source: string;
  date: string;
  children?: React.ReactNode;
}) {
  return (
    <>
      <span className={`w-[5ch] shrink-0 text-xs font-mono tabular-nums mt-0.5 ${toneClass(score)}`}>
        {scoreDisplay}
      </span>
      <span className="min-w-0">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-text-primary hover:text-accent hover:underline leading-snug"
          >
            {title}
          </a>
        ) : (
          <span className="text-sm text-text-primary leading-snug">{title}</span>
        )}
        {children}
        <span className="block text-[11px] font-mono text-text-tertiary mt-0.5">
          {source}
          {" · "}
          <Link prefetch={false} href={`/day/${date}`} className="hover:text-accent transition-colors">
            {shortDate(date)}
          </Link>
        </span>
      </span>
    </>
  );
}

export default async function WeeklyNotePage({ params }: Props) {
  const { week } = await params;
  const note = getNote(week);
  if (!note) notFound();

  const { post, facts } = note;
  const path = `/weekly/${week}`;
  const notes = visibleNotes(); // newest first
  const i = notes.findIndex((n) => n.week === week);
  const newer = i > 0 ? notes[i - 1] : null;
  const older = i < notes.length - 1 ? notes[i + 1] : null;
  const priorHref = older && older.week === facts.prior_week.week ? `/weekly/${older.week}` : null;

  const cited = citedHeadlines(note);
  const numberOf = new Map(cited.map((h) => [h.id, h]));
  const picks = pickedHeadlines(note);
  const months = noteMonths(note);
  const daysWithData = facts.days.filter((d) => d.count > 0).length;

  const crumbs: Crumb[] = [
    { label: "Dashboard", href: "/" },
    { label: "Weekly", href: "/weekly" },
    { label: `Week ${note.number}` },
  ];

  const article = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: note.title,
    description: note.dek,
    url: `${SITE_URL}${path}`,
    mainEntityOfPage: `${SITE_URL}${path}`,
    inLanguage: "en",
    ...(note.publishedOn ? { datePublished: note.publishedOn, dateModified: note.publishedOn } : {}),
    temporalCoverage: `${note.start}/${note.end}`,
    isPartOf: { "@id": `${SITE_URL}/#website` },
    // The text is machine-drafted; the site, not a person, is its author.
    author: { "@type": "Organization", name: SITE_NAME, url: SITE_URL },
    publisher: ORG,
    creditText:
      "Drafted by Claude (Anthropic) from the AI Sentiment Index's data for the week and checked by an automatic review.",
  };

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, crumbs, path)} />
      <JsonLd data={article} />
      <SiteHeader
        className="mb-10"
        ownHeading
        tagline={<>Weekly note &mdash; one week of AI coverage, and the headlines behind it.</>}
      />

      <article className="max-w-3xl mx-auto space-y-12">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={crumbs} />
          {!note.published && (
            <p className="rounded-lg border border-accent/40 bg-accent/5 px-4 py-3 text-xs font-mono text-text-primary leading-relaxed">
              Preview: this note is not published. It shows here only because WEEKLY_PREVIEW is set.
            </p>
          )}
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-text-tertiary">
            Weekly note &middot; {weekName(note)} &middot; {note.label}
          </p>
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">{note.title}</h1>
          <p className="font-serif text-lg sm:text-xl text-text-secondary leading-snug">{note.dek}</p>
          <p className="text-xs text-text-secondary leading-relaxed border-l-2 border-accent/60 pl-3">
            {note.retrospectiveNote && <>{note.retrospectiveNote} </>}
            Drafted by Claude from this week&rsquo;s data and checked by an automatic review.{" "}
            <a href="#method" className={LINK_CLASS}>
              How this note was made
            </a>
            .
          </p>
        </header>

        <section className="animate-in delay-1 rounded-xl border border-border bg-card card-glow px-5 py-5 sm:px-6 sm:py-6">
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-text-tertiary">
            Weekly mean &middot; {note.label}
          </p>
          <div className="mt-2 flex items-baseline gap-x-5 gap-y-2 flex-wrap">
            <span
              className={`text-5xl sm:text-6xl font-mono font-medium tabular-nums tracking-tight leading-none ${toneClass(facts.index.mean)}`}
            >
              {facts.index.mean_display}
            </span>
            <Change facts={facts} priorHref={priorHref} />
          </div>
          <div className="mt-5">
            <DistributionBar
              pos={facts.index.pos}
              neu={facts.index.neu}
              neg={facts.index.neg}
              countLabel={`${facts.index.count.toLocaleString("en-US")} headlines · ${daysWithData} days`}
            />
          </div>
          <p className="mt-4 text-xs text-text-secondary leading-relaxed">
            Figures as of {longDate(note.asOf)}; later-arriving headlines are not included.
          </p>
        </section>

        <div className="animate-in delay-2 space-y-9">
          {post.sections.map((s) => {
            const marks = (s.cites ?? []).flatMap((id) => {
              const h = numberOf.get(id);
              return h ? [h] : [];
            });
            const paragraphs = s.body.split(/\n{2,}/).filter((p) => p.trim());
            return (
              <section key={s.heading}>
                <h2 className="font-serif text-2xl tracking-tight mb-3">{s.heading}</h2>
                {paragraphs.map((p, k) => (
                  <p key={k} className="text-[15px] sm:text-base text-text-primary leading-[1.7] mb-3 last:mb-0">
                    {p}
                    {k === paragraphs.length - 1 && marks.length > 0 && (
                      <>
                        {" "}
                        <span className="font-mono text-[11px] text-text-tertiary">
                          {marks.map((h) => (
                            <a
                              key={h.id}
                              href={`#cite-${h.n}`}
                              title={`${h.source}: ${h.title}`}
                              aria-label={`Source ${h.n}: ${h.source}, ${h.title}`}
                              className="hover:text-accent transition-colors"
                            >
                              [{h.n}]
                            </a>
                          ))}
                        </span>
                      </>
                    )}
                  </p>
                ))}
              </section>
            );
          })}
        </div>

        {picks.length > 0 && (
          <section className="animate-in delay-3">
            <SectionLabel>Worth reading</SectionLabel>
            <SectionHeading>Picked from the week</SectionHeading>
            <ul role="list" className="rounded-xl border border-border bg-card card-glow overflow-hidden">
              {picks.map((h) => (
                <li key={h.id} className="flex items-start gap-3 px-4 py-3.5 border-b border-border/60 last:border-b-0">
                  <ScoredHeadline
                    score={h.score}
                    scoreDisplay={h.score_display}
                    title={h.title}
                    url={h.url}
                    source={h.source}
                    date={h.date}
                  >
                    <span className="block text-sm text-text-secondary leading-relaxed mt-1">{h.why}</span>
                  </ScoredHeadline>
                </li>
              ))}
            </ul>
          </section>
        )}

        {cited.length > 0 && (
          <section className="animate-in delay-3">
            <SectionLabel>Sources</SectionLabel>
            <SectionHeading>The {cited.length} headlines this note cites</SectionHeading>
            <ol role="list" className="rounded-xl border border-border bg-card card-glow overflow-hidden">
              {cited.map((h) => (
                <li
                  key={h.id}
                  id={`cite-${h.n}`}
                  className="flex items-start gap-3 px-4 py-3 border-b border-border/60 last:border-b-0 scroll-mt-6 target:bg-accent/10"
                >
                  <span className="w-[3ch] shrink-0 text-right text-xs font-mono tabular-nums text-text-tertiary mt-0.5">
                    {h.n}.
                  </span>
                  <ScoredHeadline
                    score={h.score}
                    scoreDisplay={h.score_display}
                    title={h.title}
                    url={h.url}
                    source={h.source}
                    date={h.date}
                  />
                </li>
              ))}
            </ol>
            <p className="mt-3 text-[11px] font-mono text-text-tertiary leading-relaxed">
              Numbered in the order the note cites them. The figure before each headline is its score, from −1
              (anti-AI) to +1 (pro-AI); the date opens that day&rsquo;s page with every headline.
            </p>
          </section>
        )}

        <section className="animate-in delay-4">
          <SectionLabel>The week&rsquo;s data</SectionLabel>
          <SectionHeading>Day by day</SectionHeading>
          <DayTable facts={facts} />
          <p className="mt-3 text-[11px] font-mono text-text-tertiary leading-relaxed">
            Each day&rsquo;s mean and headline count (N). Select a day for its headlines; that page also
            counts any that arrived after {longDate(note.asOf)}.
            {facts.days.some((d) => d.low_volume) &&
              ` A day marked thin had fewer than ${facts.low_volume_threshold} headlines, too few for the note to name it.`}
          </p>
        </section>

        {facts.outlets.length > 1 && (
          <section className="animate-in delay-4">
            <SectionLabel>By outlet</SectionLabel>
            <SectionHeading>Outlets, most positive to most critical</SectionHeading>
            <OutletTable facts={facts} />
            <p className="mt-3 text-[11px] font-mono text-text-tertiary leading-relaxed">
              The small number beside each outlet is its headline count; outlets with fewer than{" "}
              {facts.outlet_threshold} headlines in the week are left out.
              {facts.outlets.some((o) => o.delta_display) && " Change is against the week before."}
            </p>
          </section>
        )}

        <section id="method" className="animate-in delay-5 scroll-mt-10">
          <SectionLabel>Method</SectionLabel>
          <SectionHeading>How this note was made</SectionHeading>
          <div className="space-y-3 text-sm text-text-secondary leading-relaxed">
            <p>
              Claude, Anthropic&rsquo;s AI model, drafted this note from a fixed set of facts about the week: the
              index&rsquo;s reading for each day and each outlet, and {facts.headlines.length} of the
              week&rsquo;s {facts.index.count.toLocaleString("en-US")} headlines with the summaries their outlets
              published. {facts.headline_selection}
            </p>
            <p>
              An automatic check then compared the draft with those facts. It rejects a draft that contains a
              number the facts do not hold, a quotation that differs from its headline, a superlative the
              figures do not support, or a claim about which story moved the index. A second automatic review
              read each sentence against the headlines it cites, looking for statements credited to the wrong
              source, dropped hedges and details no headline gives, and sent what it found back for a rewrite.
            </p>
            <p>
              The note reports what the outlets published; nobody at the index checked the stories themselves.
              Its figures are as the index stood on {longDate(note.asOf)}. Outlets&rsquo; feeds sometimes deliver
              a story weeks after its date; one that arrives later counts on its day page but not here.
              Scoring is described in the{" "}
              <Link href="/methodology" className={LINK_CLASS}>
                methodology
              </Link>
              , and errors can be reported through the{" "}
              <Link href="/about" className={LINK_CLASS}>
                about page
              </Link>
              .
            </p>
          </div>
        </section>

        <div className="space-y-6">
          <p className="text-xs text-text-secondary leading-relaxed">
            The longer view:{" "}
            {months.map((m, k) => (
              <span key={m}>
                {k > 0 && " and "}
                <Link prefetch={false} href={`/monthly/${m}`} className={LINK_CLASS}>
                  {monthLabel(m)}
                </Link>
              </span>
            ))}
            {" · "}
            <Link prefetch={false} href={`/year/${note.end.slice(0, 4)}`} className={LINK_CLASS}>
              {note.end.slice(0, 4)} in review
            </Link>
            {" · "}
            <Link href="/weekly" className={LINK_CLASS}>
              all weekly notes
            </Link>
            .
          </p>
          <PrevNext
            prev={older ? { href: `/weekly/${older.week}`, label: `Week ${older.number} · ${older.label}` } : null}
            next={newer ? { href: `/weekly/${newer.week}`, label: `Week ${newer.number} · ${newer.label}` } : null}
          />
        </div>
      </article>

      <MethodologyFooter />
    </main>
  );
}
