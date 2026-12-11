import type { Metadata } from "next";
import Link from "next/link";
import { utcToday } from "@/lib/api";
import { addDays } from "@/lib/bucketing";
import { formatScore, longDate, shortDate, toneClass } from "@/lib/format";
import { LAST_BACKFILL_DAY } from "@/lib/stats";
import { decodeEntities } from "@/lib/text";
import { SITE_HOST, SITE_NAME, SITE_URL, pageMeta } from "@/lib/site";
import {
  CURATED,
  DEFINITION,
  DEFINITION_VERSION,
  JUDGE_MODEL_ID,
  MIN_STORIES_FOR_MEAN,
  NUMBERED_SOURCES,
  REVIEW,
  TRACKER,
  citations,
  coveredDays,
  isStale,
  lastModified,
  meanGapIsNoise,
  quarterLabel,
  showsMean,
  trackedStories,
  usesTheWord,
  verificationLabel,
  wordSentence,
  wordTerm,
  type QuarterRow,
  type TermRow,
  type TrackedStory,
} from "@/lib/neuralese";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import {
  Breadcrumbs,
  DistributionBar,
  JsonLd,
  LINK_CLASS,
  SectionHeading,
  SectionLabel,
  breadcrumbJsonLd,
  type Crumb,
} from "@/components/content";

// /neuralese: an explainer of the word, a dated snapshot of where things
// stood, and a tracker of the index's own coverage of "reasoning
// transparency". Rendered from two committed files (lib/neuralese.ts), so
// there is no database query and the footer carries no dataset figures.
//
// Every number here is read from data/neuralese/tracker.json or
// curated.json; the page formats and never computes. The one thing worked out
// at render time is whether the coverage data has gone stale, which is why
// the page re-renders daily instead of being fully static: a banner fixed at
// build time would never appear if the weekly refresh stopped, because
// nothing would redeploy.
export const revalidate = 86400;

const TITLE = "What is neuralese? Explainer and news coverage tracker";
const H1 = "Neuralese, explained and tracked in the news";
const DESCRIPTION = `Neuralese is an AI model reasoning in internal vectors instead of words. A sourced explainer and a weekly tracker of coverage in ${TRACKER.coverage.by_source.length} news outlets.`;
const PATH = "/neuralese";
const CRUMBS: Crumb[] = [{ label: "Dashboard", href: "/" }, { label: "Neuralese" }];
const REPO_DATA_URL = "https://github.com/bradshroyer/aisentimentindex/tree/main/data/neuralese";

export const metadata: Metadata = {
  ...pageMeta({ title: TITLE, description: DESCRIPTION, path: PATH, image: `${PATH}/opengraph-image` }),
  title: { absolute: `${TITLE} · ${SITE_NAME}` },
};

const n = (value: number) => value.toLocaleString("en-US");

const TH = "px-2 py-3 font-normal text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary";
// `relative` keeps the tables' sr-only text (absolutely positioned) inside the
// scroll box: without it, a table wider than a phone screen widens the page.
const TABLE_WRAP = "relative rounded-xl border border-border bg-card card-glow overflow-x-auto";
const NOTE = "text-[11px] font-mono text-text-tertiary leading-relaxed";
const CAVEAT = "text-xs text-text-secondary leading-relaxed border-l-2 border-accent/60 pl-3";
const SUBHEAD = "font-serif text-xl sm:text-2xl tracking-tight text-text-primary";
const DETAILS = "group rounded-xl border border-border bg-card px-5 py-4";
const SUMMARY =
  "cursor-pointer select-none text-[11px] font-mono uppercase tracking-[0.18em] text-text-secondary hover:text-accent";
// Stories shown before the rest fold into a disclosure. The folded ones stay in
// the HTML, so crawlers and find-in-page still see every story.
const STORIES_SHOWN = 10;
const TAG = "inline-block rounded border px-1.5 py-px text-[10px] font-mono uppercase tracking-[0.12em]";

function ExternalLink({
  href,
  className = LINK_CLASS,
  label,
  children,
}: {
  href: string;
  className?: string;
  /** Accessible name, when the visible text alone does not tell links apart. */
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <a href={href} className={className} aria-label={label} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** A numbered section: the label, and an h2 that names the section. */
function Section({
  id,
  label,
  heading,
  delay,
  children,
}: {
  id: string;
  label: string;
  heading: React.ReactNode;
  delay: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={`animate-in ${delay} scroll-mt-10`}>
      <SectionLabel>{label}</SectionLabel>
      <SectionHeading>
        <span id={`${id}-h`}>{heading}</span>
      </SectionHeading>
      {children}
    </section>
  );
}

/** Numbered links to the source list, as the weekly notes mark their citations. */
function Cites({ ids }: { ids: readonly string[] }) {
  const marks = citations(ids);
  if (marks.length === 0) return null;
  return (
    <>
      {" "}
      <span className="font-mono text-[11px] text-text-tertiary">
        {marks.map((s) => (
          <a
            key={s.id}
            href={`#src-${s.n}`}
            title={s.label}
            aria-label={`Source ${s.n}: ${s.label}`}
            className="hover:text-accent transition-colors"
          >
            [{s.n}]
          </a>
        ))}
      </span>
    </>
  );
}

/** A paragraph that opens with a one-word label ("Established: …") gets the label set apart. */
function Labelled({ text }: { text: string }) {
  const m = /^([A-Z][a-z]+):\s/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      <strong className="font-semibold">{m[1]}:</strong> {text.slice(m[0].length)}
    </>
  );
}

function Dash({ label }: { label: string }) {
  return (
    <span className="text-text-tertiary">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** A count with a bar beside it; the bar repeats the number and is hidden from screen readers. */
function CountBar({ count, segments, max }: { count: number; segments: { n: number; className: string }[]; max: number }) {
  return (
    <span className="flex items-center gap-2">
      <span className={`w-[3ch] shrink-0 text-right ${count > 0 ? "text-text-primary" : "text-text-tertiary"}`}>
        {n(count)}
      </span>
      <span className="flex h-2 flex-1 min-w-8 sm:min-w-16" aria-hidden="true">
        {segments.map(
          (s, i) =>
            s.n > 0 && (
              <span key={i} className={`h-full first:rounded-l-sm last:rounded-r-sm ${s.className}`} style={{ width: `${(s.n / max) * 100}%` }} />
            )
        )}
      </span>
    </span>
  );
}

function TermTable({ terms, through }: { terms: TermRow[]; through: string }) {
  const day = (d: string | null) =>
    d ? <time dateTime={d}>{shortDate(d, true)}</time> : <Dash label="no match" />;
  return (
    // Focusable so keyboard users can scroll it: at phone widths the table is wider than its box.
    <div className={TABLE_WRAP} tabIndex={0} role="region" aria-label="Term matches">
      <table className="w-full text-xs font-mono tabular-nums whitespace-nowrap">
        <caption className="sr-only">
          How many on-topic headlines from the tracked outlets use each term in the title or summary, through{" "}
          {longDate(through)}.
        </caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${TH} pl-4 text-left`}>Term</th>
            <th scope="col" className={`${TH} text-right`}>Matches</th>
            <th scope="col" className={`${TH} text-right`}>In titles</th>
            <th scope="col" className={`${TH} text-right`}>First</th>
            <th scope="col" className={`${TH} pr-4 text-right`}>Latest</th>
          </tr>
        </thead>
        <tbody>
          {terms.map((t) => (
            <tr key={t.key} className="border-b border-border/60 last:border-b-0">
              <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary">
                {t.label}
              </th>
              <td className={`px-2 py-2.5 text-right ${t.matches > 0 ? "text-text-primary" : "text-text-tertiary"}`}>
                {n(t.matches)}
              </td>
              <td className={`px-2 py-2.5 text-right ${t.in_title > 0 ? "text-text-secondary" : "text-text-tertiary"}`}>
                {n(t.in_title)}
              </td>
              <td className="px-2 py-2.5 text-right text-text-secondary">{day(t.first)}</td>
              <td className="px-2 pr-4 py-2.5 text-right text-text-secondary">{day(t.latest)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Bar fills, from existing tokens: plain counts and backfilled stories in the
// neutral tint, stories collected by RSS in the accent. The tint means
// "backfill" only in the quarter table, where the legend is; the outlet
// table's note says its bars are not split.
const COUNT_BAR = "bg-neutral/40";
const BACKFILL_BAR = COUNT_BAR;
const RSS_BAR = "bg-accent/60";

function collected(q: QuarterRow): string {
  if (q.count === 0) return "";
  if (q.rss === 0) return "backfill";
  if (q.backfill === 0) return "RSS";
  return `${n(q.backfill)} backfill · ${n(q.rss)} RSS`;
}

function QuarterTable({ quarters, through }: { quarters: QuarterRow[]; through: string }) {
  const max = Math.max(1, ...quarters.map((q) => q.count));
  return (
    <div className={TABLE_WRAP}>
      <table className="w-full text-xs font-mono tabular-nums whitespace-nowrap">
        <caption className="sr-only">
          Tracked stories by quarter through {longDate(through)}: the count, the count per 1,000 on-topic headlines,
          and how the quarter&rsquo;s stories were collected.
        </caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${TH} pl-4 text-left`}>Quarter</th>
            <th scope="col" className={`${TH} text-left`}>Stories</th>
            <th scope="col" className={`${TH} text-right`}>Per 1,000</th>
            <th scope="col" className={`${TH} pr-4 text-right`}>Collected</th>
          </tr>
        </thead>
        <tbody>
          {quarters.map((q) => (
            <tr key={q.quarter} className="border-b border-border/60 last:border-b-0">
              <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary">
                {quarterLabel(q.quarter)}
                {q.partial && <span className="block sm:inline text-text-tertiary"> so far</span>}
              </th>
              <td className="px-2 py-2.5 w-[42%]">
                <CountBar
                  count={q.count}
                  max={max}
                  segments={[
                    { n: q.backfill, className: BACKFILL_BAR },
                    { n: q.rss, className: RSS_BAR },
                  ]}
                />
              </td>
              <td className="px-2 py-2.5 text-right text-text-secondary">{q.per_1000.toFixed(2)}</td>
              <td className="px-2 pr-4 py-2.5 text-right text-text-tertiary">
                {collected(q) || <Dash label="no stories" />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OutletTable({ rows }: { rows: { source: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className={TABLE_WRAP}>
      <table className="w-full text-xs font-mono tabular-nums whitespace-nowrap">
        <caption className="sr-only">Tracked stories from each of the {rows.length}{" "}outlets, including those with none.</caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${TH} pl-4 text-left`}>Outlet</th>
            <th scope="col" className={`${TH} pr-4 text-left`}>Stories</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.source} className="border-b border-border/60 last:border-b-0">
              <th
                scope="row"
                className={`px-2 pl-4 py-2.5 text-left font-normal ${r.count > 0 ? "text-text-primary" : "text-text-tertiary"}`}
              >
                {r.source}
              </th>
              <td className="px-2 pr-4 py-2.5 w-[55%]">
                <CountBar count={r.count} max={max} segments={[{ n: r.count, className: COUNT_BAR }]} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Tracked stories in the markup of HeadlineList (components/content.tsx):
 * score, title linking to the article, the scorer's reason, then outlet and
 * date. Adds what that list has no place for: the branch, a marker when the
 * headline or summary uses the word, and a marker on round-ups.
 */
function StoryList({ stories, branchLabel }: { stories: TrackedStory[]; branchLabel: Map<string, string> }) {
  return (
    <ul role="list" className="rounded-xl border border-border bg-card card-glow overflow-hidden">
      {stories.map((s) => {
        const title = decodeEntities(s.title);
        const reason = typeof s.rationale === "string" ? s.rationale.trim() : "";
        return (
          <li key={s.id} className="flex items-start gap-3 px-4 py-3 border-b border-border/60 last:border-b-0">
            <span className={`w-[5ch] shrink-0 text-xs font-mono tabular-nums mt-0.5 ${toneClass(s.score)}`}>
              {formatScore(s.score)}
            </span>
            <span className="min-w-0">
              {s.url ? (
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-text-primary hover:text-accent hover:underline leading-snug"
                >
                  {title}
                </a>
              ) : (
                <span className="text-sm text-text-primary leading-snug">{title}</span>
              )}
              {(s.roundup || usesTheWord(s)) && (
                <span className="flex flex-wrap gap-1.5 mt-1.5">
                  {usesTheWord(s) && <span className={`${TAG} border-accent/50 text-accent`}>uses the word</span>}
                  {s.roundup && <span className={`${TAG} border-border text-text-secondary`}>round-up, not counted</span>}
                </span>
              )}
              {reason && <span className="block text-xs text-text-secondary leading-snug mt-1">{reason}</span>}
              <span className="block text-[11px] font-mono text-text-tertiary mt-0.5">
                {s.source}
                {" · "}
                <Link prefetch={false} href={`/day/${s.date}`} className="hover:text-accent transition-colors">
                  <time dateTime={s.date}>{shortDate(s.date, true)}</time>
                </Link>
                {branchLabel.has(s.branch) && <> &middot; {branchLabel.get(s.branch)}</>}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export default function NeuralesePage() {
  const { coverage, universe, terms, through, first_date: firstDate } = TRACKER;
  const reviewed = longDate(CURATED.reviewed);
  const throughLong = longDate(through);
  const word = wordTerm();
  const wordStories = trackedStories(word.story_ids);
  const stale = isStale(through, utcToday());
  const outlets = coverage.by_source.length;
  const branchLabel = new Map(coverage.by_branch.map((b) => [b.branch, b.label]));
  const [lead, ...rest] = CURATED.explainer;
  const rssOnlyFrom = longDate(addDays(LAST_BACKFILL_DAY, 1));
  const mean = showsMean() ? coverage.mean : null;

  const webPage = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${SITE_URL}${PATH}`,
    url: `${SITE_URL}${PATH}`,
    name: H1,
    description: DESCRIPTION,
    dateModified: lastModified(),
    isPartOf: { "@id": `${SITE_URL}/#website` },
    about: { "@type": "Thing", name: "Neuralese" },
    isBasedOn: { "@id": `${SITE_URL}/#dataset` },
  };

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, PATH)} />
      <JsonLd data={webPage} />
      <SiteHeader
        className="mb-10"
        ownHeading
        tagline={<>Neuralese: what the word means, and how the tracked outlets cover it.</>}
      />

      <article className="max-w-3xl mx-auto space-y-14">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">{H1}</h1>
          <p className="font-serif text-lg sm:text-xl text-text-secondary leading-snug">{CURATED.definition}</p>
          <p className="text-[11px] font-mono text-text-tertiary leading-relaxed">
            Explainer drafted by Claude, an AI model; last revised{" "}
            <time dateTime={CURATED.reviewed}>{reviewed}</time> &middot; Coverage through{" "}
            <time dateTime={through}>{throughLong}</time>, updated weekly
          </p>
          {stale && (
            <p className="rounded-lg border border-accent/40 bg-accent/5 px-4 py-3 text-xs font-mono text-text-primary leading-relaxed">
              The coverage data on this page has not updated since {throughLong}. The weekly refresh may have stopped;
              the counts below end on that date.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-border bg-card card-glow px-4 py-4 sm:px-5 flex flex-col-reverse justify-end gap-2">
              <dt className="text-xs text-text-secondary leading-snug">
                {word.matches === 1 ? "headline in the index that uses" : "headlines in the index that use"}{" "}the
                word &ldquo;neuralese&rdquo;
              </dt>
              <dd className="text-4xl sm:text-5xl font-mono font-medium tabular-nums tracking-tight leading-none text-text-primary">
                {n(word.matches)}
              </dd>
            </div>
            <div className="rounded-xl border border-border bg-card card-glow px-4 py-4 sm:px-5 flex flex-col-reverse justify-end gap-2">
              <dt className="text-xs text-text-secondary leading-snug">
                tracked {coverage.count === 1 ? "story" : "stories"}{" "}on reasoning transparency since {longDate(firstDate)}
              </dt>
              <dd className="text-4xl sm:text-5xl font-mono font-medium tabular-nums tracking-tight leading-none text-text-primary">
                {n(coverage.count)}
              </dd>
            </div>
          </dl>
          <p className={NOTE}>
            Both counts cover the headlines and summaries the index collected from the {outlets}{" "}outlets it
            tracks, through {throughLong}; a headline the index did not collect is not counted. See{" "}
            <a href="#word" className={LINK_CLASS}>the word</a> and{" "}
            <a href="#coverage" className={LINK_CLASS}>the coverage</a>.
          </p>
        </header>

        {lead && (
          <Section id="explainer" label="01 · Explainer" heading={lead.heading} delay="delay-1">
            <div className="space-y-9">
              {[lead, ...rest].map((s, i) => (
                <div key={s.id} id={s.id} className="scroll-mt-10">
                  {i > 0 && <h3 className={`${SUBHEAD} mb-3`}>{s.heading}</h3>}
                  {s.paragraphs.map((p, k) => (
                    <p key={k} className="text-[15px] sm:text-base text-text-primary leading-[1.7] mb-3 last:mb-0">
                      <Labelled text={p.text} />
                      <Cites ids={p.sources} />
                    </p>
                  ))}
                </div>
              ))}
            </div>
          </Section>
        )}

        <Section id="not" label="02 · Often confused" heading="What gets confused with neuralese" delay="delay-2">
          <p className="text-sm text-text-secondary leading-relaxed mb-5">
            Several nearby ideas are easy to mix up with neuralese. Each row says what the thing is and how it differs
            from the definition this page uses.
          </p>
          <div className={TABLE_WRAP}>
            <table role="table" className="w-full text-sm">
              <caption className="sr-only">Ideas often confused with neuralese: what each is, and how it differs.</caption>
              <thead role="rowgroup" className="hidden sm:table-header-group border-b border-border">
                <tr role="row">
                  <th role="columnheader" scope="col" className={`${TH} pl-4 text-left`}>Often confused with</th>
                  <th role="columnheader" scope="col" className={`${TH} text-left`}>What it is</th>
                  <th role="columnheader" scope="col" className={`${TH} pr-4 text-left`}>How it differs</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {CURATED.not_this.map((r) => (
                  <tr
                    key={r.term}
                    role="row"
                    className="block sm:table-row px-4 py-4 sm:p-0 border-b border-border/60 last:border-b-0"
                  >
                    <th
                      role="rowheader"
                      scope="row"
                      className="block sm:table-cell sm:w-[22%] sm:pl-4 sm:pr-2 sm:py-4 text-left align-top font-serif font-normal text-lg leading-snug text-text-primary"
                    >
                      {r.term}
                    </th>
                    <td
                      role="cell"
                      className="block sm:table-cell sm:w-[34%] sm:px-2 sm:py-4 mt-3 sm:mt-0 align-top text-text-secondary leading-relaxed"
                    >
                      <span className={`sm:hidden block mb-1 ${NOTE} uppercase tracking-[0.18em]`}>What it is</span>
                      {r.what}
                    </td>
                    <td
                      role="cell"
                      className="block sm:table-cell sm:pl-2 sm:pr-4 sm:py-4 mt-3 sm:mt-0 align-top text-text-secondary leading-relaxed"
                    >
                      <span className={`sm:hidden block mb-1 ${NOTE} uppercase tracking-[0.18em]`}>How it differs</span>
                      {r.difference}
                      <Cites ids={r.sources} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section
          id="snapshot"
          label="03 · Snapshot"
          heading={<>Where things stood on {reviewed}</>}
          delay="delay-3"
        >
          <p className={`${CAVEAT} mb-5`}>
            <span className="text-text-primary">A dated snapshot:</span> what was found on {reviewed}, written in the
            past tense so it stays true. The coverage counts below are the part that updates.
          </p>
          <ul role="list" className="space-y-3">
            {CURATED.snapshot.map((b, i) => (
              <li key={i} className="rounded-xl border border-border bg-card card-glow px-5 py-4 text-sm text-text-primary leading-relaxed">
                {b.text}
                <Cites ids={b.sources} />
              </li>
            ))}
          </ul>

          <h3 id="key-dates" className={`${SUBHEAD} mt-10 mb-3 scroll-mt-10`}>Key dates</h3>
          <ol role="list" className="rounded-xl border border-border bg-card card-glow overflow-hidden">
            {CURATED.key_dates.map((k) => {
              const [source] = citations([k.source]);
              const days = coveredDays(k);
              return (
                <li
                  key={`${k.date}-${k.source}`}
                  className="px-4 py-3 border-b border-border/60 last:border-b-0 sm:grid sm:grid-cols-[8.5rem_1fr] sm:gap-4"
                >
                  <time dateTime={k.date} className="block text-[11px] font-mono text-text-tertiary pt-0.5">
                    {longDate(k.date)}
                  </time>
                  <div>
                    <p className="text-sm text-text-primary leading-snug">{k.label}</p>
                    <p className={`${NOTE} mt-1`}>
                      {source && (
                        <>
                          <ExternalLink
                            href={source.url}
                            label={`${verificationLabel(source)}: ${source.label}`}
                            className="underline decoration-border underline-offset-2 hover:text-accent transition-colors"
                          >
                            {verificationLabel(source)}
                          </ExternalLink>
                          <Cites ids={[k.source]} />
                        </>
                      )}
                      {days.length > 0 && (
                        <>
                          {" · "}Covered in the index:{" "}
                          {days.map((d, i) => (
                            <span key={d.date}>
                              {i > 0 && ", "}
                              <Link
                                prefetch={false}
                                href={`/day/${d.date}`}
                                className="underline decoration-border underline-offset-2 hover:text-accent transition-colors"
                              >
                                {shortDate(d.date, true)}
                              </Link>{" "}
                              ({d.outlets.join(", ")})
                            </span>
                          ))}
                        </>
                      )}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className={`${NOTE} mt-3`}>
            &ldquo;Primary source&rdquo; links to where the event was published; &ldquo;via&rdquo; names the outlet
            through which it was read. &ldquo;Covered in the index&rdquo; links to the day page of stories on the
            tracked list below that reported the event; a date without it may still have been covered by headlines
            that are not on that list.
          </p>

          <h3 id="elsewhere" className={`${SUBHEAD} mt-10 mb-3 scroll-mt-10`}>Tracked elsewhere</h3>
          <p className="text-sm text-text-secondary leading-relaxed mb-4">
            For the current state of the question itself, these sites follow it. They are independent of this site,
            and this site has not checked their ratings.
          </p>
          <ul role="list" className="rounded-xl border border-border bg-card card-glow overflow-hidden">
            {CURATED.elsewhere.map((e) => (
              <li key={e.url} className="px-4 py-3 border-b border-border/60 last:border-b-0">
                <ExternalLink href={e.url} className="text-sm text-text-primary hover:text-accent hover:underline leading-snug">
                  {e.label}
                </ExternalLink>
                <span className="block text-xs text-text-secondary leading-relaxed mt-1">{e.note}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="word" label="04 · The word" heading="The word in tracked headlines" delay="delay-4">
          <p className="text-sm text-text-primary leading-relaxed mb-5">{wordSentence()}</p>
          <TermTable terms={terms} through={through} />
          <p className={`${NOTE} mt-3`}>
            Matches are on-topic headlines since {longDate(firstDate)}, whose title or outlet summary contains the term;
            &ldquo;in titles&rdquo; counts the title alone. Two rows count several phrasings of one idea: the looped
            layers row also counts &ldquo;recurrent depth&rdquo;, &ldquo;opaque recurrence&rdquo; and &ldquo;looped
            transformer&rdquo;, and the latent reasoning row also counts &ldquo;latent space reasoning&rdquo; and
            &ldquo;continuous thought&rdquo;. Article text is not read, so a word used only in the body of a story is
            not counted. Nor is a headline the index did not collect, such as one on an outlet page outside the feed
            it reads. The other rows are related terms, for comparison.
          </p>
          {word.matches > 0 && wordStories.length > 0 && (
            <div className="mt-6">
              <h3 className="text-xs font-mono uppercase tracking-[0.18em] text-text-secondary mb-2">
                {wordStories.length === word.matches
                  ? "Headlines that use the word"
                  : `Headlines that use the word (${n(wordStories.length)} of ${n(word.matches)} are on the tracked list)`}
              </h3>
              <StoryList stories={wordStories} branchLabel={branchLabel} />
            </div>
          )}
        </Section>

        <Section id="coverage" label="05 · Coverage" heading="Coverage of reasoning transparency" delay="delay-4">
          <div className="space-y-10">
            <div className="space-y-4">
              <p className="text-sm text-text-secondary leading-relaxed">
                The word is rare in headlines, so the tracker counts a wider subject that this site defined:{" "}
                <span className="text-text-primary">reasoning transparency</span>, meaning coverage of whether people
                can read how AI models reason or communicate.
              </p>
              <div id="definition" className="rounded-xl border border-border bg-card px-5 py-5 sm:px-6 space-y-3 text-sm text-text-secondary leading-relaxed scroll-mt-10">
                <h3 className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-tertiary">
                  What is counted &middot; definition version {DEFINITION_VERSION}
                </h3>
                <p>{DEFINITION.lead}</p>
                <ol role="list" className="space-y-2">
                  {DEFINITION.branches.map((b) => (
                    <li key={b.branch}>
                      <span className="text-text-primary">{b.label}.</span> {b.text}
                    </li>
                  ))}
                </ol>
                <p>{DEFINITION.out}</p>
                <p>{DEFINITION.roundups}</p>
              </div>
              <p className="text-sm text-text-primary leading-relaxed">
                From {longDate(firstDate)}, through {throughLong}, {n(coverage.count)}{" "}
                {coverage.count === 1 ? "story" : "stories"}{" "}from the {outlets}{" "}tracked outlets met this definition.
                {coverage.roundups > 0 && (
                  <>
                    {" "}
                    {n(coverage.roundups)}{" "}newsletter {coverage.roundups === 1 ? "round-up" : "round-ups"}{" "}that{" "}
                    {coverage.roundups === 1 ? "repeats" : "repeat"}{" "}one of them{" "}
                    {coverage.roundups === 1 ? "is" : "are"}{" "}listed and left out of the counts.
                  </>
                )}
                {coverage.pending > 0 && (
                  <>
                    {" "}
                    {n(coverage.pending)}{" "}candidate {coverage.pending === 1 ? "story is" : "stories are"}{" "}awaiting
                    review.
                  </>
                )}
              </p>
              <p className="text-xs font-mono text-text-secondary leading-relaxed">
                By branch:{" "}
                {coverage.by_branch.map((b, i) => (
                  <span key={b.branch}>
                    {i > 0 && " · "}
                    {b.label} <span className="text-text-primary tabular-nums">{n(b.count)}</span>
                  </span>
                ))}
              </p>
            </div>

            <div>
              <h3 id="quarters" className={`${SUBHEAD} mb-3 scroll-mt-10`}>By quarter</h3>
              <QuarterTable quarters={coverage.by_quarter} through={through} />
              <p className={`${NOTE} mt-3 flex flex-wrap items-center gap-x-4 gap-y-1`}>
                <span className="flex items-center gap-1.5">
                  <span className={`inline-block h-2 w-3 rounded-sm ${BACKFILL_BAR}`} aria-hidden="true" /> backfill
                </span>
                <span className="flex items-center gap-1.5">
                  <span className={`inline-block h-2 w-3 rounded-sm ${RSS_BAR}`} aria-hidden="true" /> RSS
                </span>
                <span>Per 1,000 = tracked stories per 1,000 on-topic headlines in the quarter.</span>
              </p>
              <p className={`${CAVEAT} mt-4`}>
                <span className="text-text-primary">Do not read this as a trend across spring 2026.</span> Before{" "}
                {rssOnlyFrom}, most headlines came from a backfill that searched whole sites and stored longer
                excerpts; from that date on, they come from the outlets&rsquo; RSS feeds alone. The two methods pick
                different stories and give the definition different amounts of text to match, so counts on either
                side of that date are not comparable. See{" "}
                <Link href="/methodology#collection-eras" className={LINK_CLASS}>collection eras</Link>.
              </p>
            </div>

            <div>
              <h3 id="outlets" className={`${SUBHEAD} mb-3 scroll-mt-10`}>By outlet</h3>
              <OutletTable rows={coverage.by_source} />
              <p className={`${NOTE} mt-3`}>
                All {outlets}{" "}tracked outlets, including those with no story on the list. Round-ups are not counted.
                Each bar is the outlet&rsquo;s total and is not split into backfill and RSS.
              </p>
            </div>

            <div>
              <h3 id="stories" className={`${SUBHEAD} mb-3 scroll-mt-10`}>The stories</h3>
              <StoryList stories={coverage.stories.slice(0, STORIES_SHOWN)} branchLabel={branchLabel} />
              {coverage.stories.length > STORIES_SHOWN && (
                <details className="mt-3">
                  <summary className={SUMMARY}>
                    Show the other {n(coverage.stories.length - STORIES_SHOWN)}{" "}stories
                  </summary>
                  <div className="mt-3">
                    <StoryList stories={coverage.stories.slice(STORIES_SHOWN)} branchLabel={branchLabel} />
                  </div>
                </details>
              )}
              <p className={`${NOTE} mt-3`}>
                Newest first. The figure before each headline is its score, from −1 (critical of AI) to +1 (positive
                about AI), with the scorer&rsquo;s one-line reason under the title; the date opens that day&rsquo;s
                page.
                {coverage.stories.some(usesTheWord) && (
                  <>{" "}&ldquo;Uses the word&rdquo; marks a headline or summary containing &ldquo;neuralese&rdquo;.</>
                )}
              </p>
            </div>
          </div>
        </Section>

        <Section id="tone" label="06 · Tone" heading="How it reads" delay="delay-5">
          {mean !== null ? (
            <div className="space-y-4">
              <p className="text-sm text-text-primary leading-relaxed">
                From {longDate(firstDate)}, through {throughLong}, the {n(coverage.count)}{" "}tracked stories had a simple
                (unweighted) mean score of {formatScore(mean)}, beside {formatScore(universe.mean)}{" "}for all{" "}
                {n(universe.headlines)}{" "}on-topic headlines over the same period.
              </p>
              <div className={TABLE_WRAP}>
                <table className="w-full text-xs font-mono tabular-nums">
                  <caption className="sr-only">
                    Simple mean score of the tracked stories beside the simple mean of every on-topic headline,{" "}
                    {longDate(firstDate)}, through {throughLong}.
                  </caption>
                  <thead className="border-b border-border">
                    <tr>
                      <th scope="col" className={`${TH} pl-4 text-left`}>Headlines</th>
                      <th scope="col" className={`${TH} text-right`}>Count</th>
                      <th scope="col" className={`${TH} pr-4 text-right`}>Simple mean</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-border/60">
                      <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary">
                        Tracked stories
                        <span className="block text-[10px] text-text-tertiary">reasoning transparency; round-ups left out</span>
                      </th>
                      <td className="px-2 py-2.5 text-right text-text-secondary">{n(coverage.count)}</td>
                      <td className={`px-2 pr-4 py-2.5 text-right ${toneClass(mean)}`}>{formatScore(mean)}</td>
                    </tr>
                    <tr>
                      <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary">
                        All on-topic headlines
                        <span className="block text-[10px] text-text-tertiary">every outlet, same period</span>
                      </th>
                      <td className="px-2 py-2.5 text-right text-text-secondary">{n(universe.headlines)}</td>
                      <td className={`px-2 pr-4 py-2.5 text-right ${toneClass(universe.mean)}`}>
                        {formatScore(universe.mean)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <DistributionBar
                pos={coverage.pos}
                neu={coverage.neu}
                neg={coverage.neg}
                countLabel={`${n(coverage.count)} tracked stories`}
              />
              <p className={CAVEAT}>
                <span className="text-text-primary">Read with care:</span>{" "}both figures are simple means, with every
                headline counted once and no weighting. The score measures each headline&rsquo;s stance toward AI, not
                its stance toward opaque reasoning: a story about a new tool for reading a model&rsquo;s internals
                can score positive, and a warning about unreadable reasoning can score negative. With this few stories, a
                handful can move the mean.
                {meanGapIsNoise() && (
                  <>
                    {" "}The gap between the two figures is smaller than the uncertainty in a mean of{" "}
                    {n(coverage.count)}{" "}stories, so it does not show that this coverage is more or less positive
                    than AI coverage in general.
                  </>
                )}{" "}
                The mean also mixes all three branches (
                {coverage.by_branch.map((b, i) => (
                  <span key={b.branch}>
                    {i > 0 && ", "}
                    {b.label}{" "}{n(b.count)}
                  </span>
                ))}
                ), so it is not the tone of coverage of unreadable reasoning alone.
              </p>
            </div>
          ) : (
            <p className="text-sm text-text-secondary leading-relaxed">
              The mean score of the tracked stories is withheld until there are {MIN_STORIES_FOR_MEAN}{" "}stories; there{" "}
              {coverage.count === 1 ? "is" : "are"} {n(coverage.count)}{" "}so far. Below that number a handful of
              stories would decide it. Each story&rsquo;s own score is in the list above.
            </p>
          )}
        </Section>

        <Section id="questions" label="07 · Questions" heading="Common questions" delay="delay-5">
          <div className="space-y-10">
            {CURATED.questions.map((q) => (
              <div key={q.q} className="space-y-2">
                <h3 className={SUBHEAD}>{q.q}</h3>
                <p className="text-sm text-text-secondary leading-relaxed">
                  {q.a}
                  <Cites ids={q.sources} />
                </p>
              </div>
            ))}
          </div>
        </Section>

        <Section id="method" label="08 · Method" heading="How this page is made" delay="delay-5">
          <p className="text-sm text-text-secondary leading-relaxed">
            A headline is a candidate when the index&rsquo;s topic tags file it under safety or science, or when it
            matches a keyword rule such as &ldquo;chain of thought&rdquo; or &ldquo;interpretability&rdquo;: through{" "}
            {throughLong}, {n(coverage.candidates)}{" "}candidates from the {outlets}{" "}tracked outlets. Each is judged
            against the <a href="#definition" className={LINK_CLASS}>written definition</a>: headlines through{" "}
            {longDate(coverage.reviewed_through)}{" "}in one review by Claude (a first pass, then a majority vote of three
            passes over the shortlist), later ones once a week by {JUDGE_MODEL_ID}. Every decision is kept in the{" "}
            <ExternalLink href={REPO_DATA_URL}>repository</ExternalLink>. The explainer, snapshot and questions are
            written text, drafted by Claude, Anthropic&rsquo;s AI model, and checked against each cited source.
          </p>

          <h3 id="limits" className={`${SUBHEAD} mt-10 mb-3 scroll-mt-10`}>Limits</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm text-text-secondary leading-relaxed marker:text-text-tertiary">
            <li>
              The word itself is rare in headlines, so the count follows a subject this site defined, not the word. A
              different definition would give different counts.
            </li>
            <li>
              Stories are missed. The index keeps only headlines that pass a keyword filter for AI and, since{" "}
              {rssOnlyFrom}, reads only each outlet&rsquo;s RSS feed. It reads the headline, the summary and its own
              scoring reason, never the article.
            </li>
            <li>
              The numbers are small, a few outlets supply most of the list (see{" "}
              <a href="#outlets" className={LINK_CLASS}>by outlet</a>), and the collection method changed partway
              through (see the note under the quarter table).
            </li>
            <li>
              Scores measure stance toward AI, not stance toward opaque reasoning. Scoring is described in the{" "}
              <Link href="/methodology" className={LINK_CLASS}>methodology</Link>, and errors can be reported through
              the <Link href="/about" className={LINK_CLASS}>about page</Link>.
            </li>
          </ul>

          <details className={`${DETAILS} mt-6`}>
            <summary className={SUMMARY}>Full method and review details</summary>
            <div className="mt-4 space-y-3 text-sm text-text-secondary leading-relaxed">
            <p>
              <span className="text-text-primary">Candidates.</span> The tracker reads the same headlines as the rest
              of the index: on-topic headlines from the {outlets}{" "}tracked outlets, dated {longDate(firstDate)}{" "}onward.
              A headline becomes a candidate when the index&rsquo;s topic tags file it under safety or science, or
              when its title, summary or scoring reason matches a keyword rule (phrases such as &ldquo;chain of
              thought&rdquo;, &ldquo;interpretability&rdquo; or &ldquo;black box&rdquo;). Through {throughLong}, that
              made {n(coverage.candidates)}{" "}candidates. Each one is read against the{" "}
              <a href="#definition" className={LINK_CLASS}>written definition</a> (version {DEFINITION_VERSION}).
            </p>
            <p>
              <span className="text-text-primary">History.</span> Headlines dated through{" "}
              {longDate(coverage.reviewed_through)}{" "}were read on {longDate(REVIEW.on)}{" "}by Claude,
              Anthropic&rsquo;s AI model, in an editing session: a first pass over {n(REVIEW.candidates)}{" "}candidate
              headlines, then three separate passes by the same model over the {n(REVIEW.shortlisted)}{" "}that were
              shortlisted, decided by majority vote. One headline the vote had counted was then taken out by hand,
              because it was the same article as another on the list under a second headline, and one story the
              candidate rule had missed was added by hand. Every decision, including each of the{" "}
              {n(REVIEW.candidates - REVIEW.shortlisted)}{" "}candidates the first pass set aside, is kept in the{" "}
              <ExternalLink href={REPO_DATA_URL}>repository</ExternalLink>, where it can be corrected by hand; a hand
              correction is never rejudged.
            </p>
            <p>
              <span className="text-text-primary">New stories.</span> Candidates that reach the index later are
              judged once a week, after the weekly dataset export, by {JUDGE_MODEL_ID}{" "}against the same
              definition, one headline at a time, from the title, the outlet&rsquo;s summary and the scorer&rsquo;s
              one-line reason. A headline that model declines to judge goes to a second Claude model, and the
              decision records which model made it. A headline or summary that uses the word
              &ldquo;neuralese&rdquo; is included without a judgment. Each decision is added to the same file.
            </p>
            <p>
              <span className="text-text-primary">Explainer and snapshot.</span>{" "}The explainer, the comparison table,
              the snapshot and the questions are written text kept in the same folder, not generated from the
              index&rsquo;s data. They were first drafted on {longDate(CURATED.first_drafted)}{" "}by Claude,
              Anthropic&rsquo;s AI model, in an editing session, from sources it opened that day. A second pass by
              the same model then reopened each source and checked every passage that cites it, and passages that
              did not hold up were corrected or removed. Where the text says &ldquo;we read&rdquo; or &ldquo;we
              found&rdquo;, the reading and the searching were the model&rsquo;s. Every source in the list below was
              opened on the date marked &ldquo;checked&rdquo;. A source marked secondary is an outlet&rsquo;s account
              of something that was not read first-hand. The text changes only when it is revised, and the &ldquo;last
              revised&rdquo; date at the top of the page is the last time that happened.
            </p>
            <p>
                <span className="text-text-primary">Judgment calls.</span> Inclusion is judged from a headline and
                summary, so the same event can be counted for one outlet and not another, depending on how each
                framed it. Two MIT Technology Review stories, of July 13 and October 19, 2026, were counted on the
                strength of other headlines in the index rather than their own headline and summary alone; their
                entries in the repository give the reason.
              </p>
              <p>
                <span className="text-text-primary">Two ways of judging.</span> History was judged in one review
                session by several passes and a majority vote, later headlines by a single model call each. On{" "}
                {longDate(REVIEW.eval.on)}, the weekly judge re-judged {n(REVIEW.eval.compared)}{" "}reviewed headlines
                (every one the review let in and as many it kept out) and agreed on {n(REVIEW.eval.agreed)}: it let
                in {n(REVIEW.eval.matchesFound)} of the {n(REVIEW.eval.matches)} and kept out{" "}
                {n(REVIEW.eval.rejectionsKept)} of the {n(REVIEW.eval.rejections)}. That is close, not identical, so
                later stories may be let in a little more or less readily than earlier ones.
              </p>
            </div>
          </details>

          <h3 id="sources" className={`${SUBHEAD} mt-10 mb-3 scroll-mt-10`}>
            The {n(NUMBERED_SOURCES.length)}{" "}sources this page cites
          </h3>
          <ol role="list" className="rounded-xl border border-border bg-card card-glow overflow-hidden">
            {NUMBERED_SOURCES.map((s) => (
              <li
                key={s.id}
                id={`src-${s.n}`}
                className="group flex items-start gap-3 px-4 py-3 border-b border-border/60 last:border-b-0 scroll-mt-6 target:bg-accent/10"
              >
                <span className="w-[3ch] shrink-0 text-right text-xs font-mono tabular-nums text-text-tertiary group-target:text-text-secondary mt-0.5">
                  {s.n}.
                </span>
                <span className="min-w-0 break-words">
                  <ExternalLink href={s.url} className="text-sm text-text-primary hover:text-accent hover:underline leading-snug">
                    {s.label}
                  </ExternalLink>
                  <span className="block text-[11px] font-mono text-text-tertiary group-target:text-text-secondary mt-0.5">
                    {s.publisher}{" "}&middot; <time dateTime={s.date}>{longDate(s.date)}</time> &middot;{" "}
                    {s.verification === "secondary" && s.via ? `secondary, via ${s.via}` : s.verification}{" "}&middot;
                    checked {shortDate(s.checked, true)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <p className={`${NOTE} mt-3`}>
            Numbered in the order the page first cites them. Primary: the linked page is where the claim was
            published. Secondary: the claim originated elsewhere and was read only through the outlet named.
          </p>

          <h3 id="cite" className={`${SUBHEAD} mt-10 mb-3 scroll-mt-10`}>How to cite</h3>
          <p className="rounded-xl border border-border bg-surface-alt/60 px-4 py-3 text-xs font-mono text-text-secondary leading-relaxed break-words">
            {SITE_NAME}, &ldquo;{H1}&rdquo;, explainer revised {reviewed}, coverage through {throughLong}. {SITE_HOST}
            {PATH}
          </p>
          <p className="mt-2 text-[11px] font-mono text-text-tertiary">
            When quoting a count, give the date it runs through: the coverage figures update weekly.
          </p>
        </Section>
      </article>

      <MethodologyFooter />
    </main>
  );
}
