import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyToc } from "@/components/MethodologyToc";
import sources from "@/data/sources.json";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { SCORER_MODEL_ID, SCORER_NAME, pageMeta, vdUrl } from "@/lib/site";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import { getDailyScores } from "@/lib/data";
import { lastCompleteDay, utcToday } from "@/lib/api";
import { formatScore, longDate } from "@/lib/format";
import { EQUAL_WEIGHT_MIN_HEADLINES, MIN_DAYS_FOR_YEAR_CLAIM, yearStats, type PeriodStats } from "@/lib/stats";

const activeSources = sources.filter((s) => (s as { active?: boolean }).active !== false);

export const revalidate = 21600;

const DESCRIPTION = `How the AI Sentiment Index works: ${SCORER_NAME} scores every AI headline from ${ACTIVE_SOURCE_COUNT} outlets for its stance toward AI on a −1.0 to +1.0 scale, with a lexicon fallback, a pipeline that runs several times a day, two collection eras, and honest limitations.`;

export const metadata: Metadata = pageMeta({
  title: "Methodology",
  description: DESCRIPTION,
  path: "/methodology",
});

const TOC_SECTIONS = [
  { n: "01", id: "scoring", label: "Scoring" },
  { n: "02", id: "model-choice", label: "Model choice" },
  { n: "03", id: "pipeline", label: "Pipeline" },
  { n: "04", id: "sources", label: "Sources" },
  { n: "05", id: "collection-eras", label: "Collection eras" },
  { n: "06", id: "weighting", label: "Weighting" },
  { n: "07", id: "data", label: "Data" },
  { n: "08", id: "limitations", label: "Limitations" },
];

const PIPELINE = [
  { step: "RSS feeds", detail: `${ACTIVE_SOURCE_COUNT} outlets` },
  { step: "GitHub Actions", detail: "cron · several times a day" },
  { step: "Claude scoring", detail: "title + summary" },
  { step: "Supabase", detail: "headlines · daily_scores" },
  { step: "Next.js ISR", detail: "refreshed after each run" },
];

// Dates and counts in the collection-eras section come from the 2026-12-01
// export (scripts/export_data.py derives `collection` per row) and the
// current model's scores.
const COLLECTION_ERAS = [
  {
    label: "Backfill only",
    span: "Jan 1, 2025 – Mar 24, 2026",
    detail: "Collected afterwards from a news-search API",
  },
  {
    label: "Both methods",
    span: "Mar 25 – Apr 22, 2026",
    detail: "Live RSS begins alongside the backfill",
  },
  {
    label: "Live RSS only",
    span: "From Apr 23, 2026",
    detail: "Each outlet’s own RSS feed",
  },
];

const FAILURE_MODES = [
  {
    n: "01",
    title: "Substring matching.",
    body: (
      <>
        &ldquo;ban&rdquo; matched &ldquo;bank&rdquo; and &ldquo;banking&rdquo;,
        so headlines about banks were docked for prohibitions that were never
        there.
      </>
    ),
  },
  {
    n: "02",
    title: "Context blindness.",
    body: (
      <>
        A lexicon sees &ldquo;wins court order pausing ban&rdquo; as a pile of
        negative words. It cannot model who won, or what winning means for AI.
      </>
    ),
  },
  {
    n: "03",
    title: "News and legal language.",
    body: (
      <>
        Coverage of regulation and litigation uses charged vocabulary in
        neutral or even positive constructions &mdash; and a lexicon scores the
        vocabulary.
      </>
    ),
  },
];

const LIMITATIONS = [
  {
    title: "RSS is a moving window",
    body: (
      <>
        Feeds retain roughly a week of history, and the backfill that
        supplied the early history is no longer run. If ingestion stalls for
        longer than that, the missed headlines are permanently lost.
      </>
    ),
  },
  {
    title: "Two collection methods",
    body: (
      <>
        Headlines before late March 2026 were collected differently from those
        after, so comparisons across that switch are approximate. See{" "}
        <a
          href="#collection-eras"
          className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
        >
          collection eras
        </a>
        .
      </>
    ),
  },
  {
    title: "One model’s judgment",
    body: (
      <>
        Sentiment is subjective, and every score here is a single model reading
        a single prompt. The aggregate trend is more trustworthy than any
        individual score. The same problem, that one run is one draw from a
        distribution, comes up whenever a model-backed feature is tested; there
        is a note on it at Veteran Design:{" "}
        <a
          href={vdUrl("/notes/how-to-usability-test-an-ai-feature", "methodology")}
          className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
          target="_blank"
          rel="noopener"
        >
          How to usability test an AI feature
        </a>
        .
      </>
    ),
  },
  {
    title: "The scorer has a stake",
    body: (
      <>
        Claude is made by Anthropic, and in a test it scored the same story
        0.015 higher when it was about Anthropic than when it was about
        OpenAI. See{" "}
        <a
          href="#name-swap"
          className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
        >
          the name-swap test
        </a>
        .
      </>
    ),
  },
  {
    title: "The fallback is weaker",
    body: (
      <>
        When scoring falls back to the lexicon, word-boundary regexes prevent
        the worst substring errors, but it still cannot read context &mdash;
        the exact failure that motivated the switch.
      </>
    ),
  },
  {
    title: "It costs money",
    body: (
      <>
        Roughly $5 a month in API calls at about 1,800 new headlines a
        month. If the key is absent or the API errors, the index degrades to
        lexicon scoring rather than stopping.
      </>
    ),
  },
  {
    title: "Volume moves the needle",
    body: (
      <>
        The daily mean weighs every headline equally, so prolific outlets and
        AI-vertical feeds pull harder than occasional publishers &mdash; and
        any change to the source list shows up in the index itself. Long-range
        comparisons read best alongside the per-source view.
      </>
    ),
  },
];

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-tertiary mb-3">
      {children}
    </p>
  );
}

function Mono({ children }: { children: React.ReactNode }) {
  return (
    <code className="font-mono text-[0.8em] text-text-primary bg-surface-alt rounded px-1.5 py-0.5 whitespace-nowrap">
      {children}
    </code>
  );
}

/** One row per year with data, through the last complete day. */
function weightingRows(): Promise<{ rows: { year: number; partial: boolean; stats: PeriodStats }[]; through: string | null; days: number; total: number; first: string; last: string }> {
  return getDailyScores().then((dailyScores) => {
    const last = lastCompleteDay(dailyScores, utcToday());
    const through = last?.date ?? null;
    const years = [...new Set(dailyScores.map((d) => parseInt(d.date.slice(0, 4), 10)))];
    const rows = through
      ? years
          .filter((y) => `${y}-01-01` <= through)
          .map((y) => ({ year: y, partial: through < `${y}-12-31`, stats: yearStats(dailyScores, y, through) }))
      : [];
    return {
      rows,
      through,
      days: dailyScores.length,
      total: dailyScores.reduce((sum, d) => sum + d.count, 0),
      first: dailyScores[0]?.date ?? "",
      last: dailyScores[dailyScores.length - 1]?.date ?? "",
    };
  });
}

function WeightingTable({ rows }: { rows: { year: number; partial: boolean; stats: PeriodStats }[] }) {
  const th = "px-2 py-3 font-normal text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary";
  const v = (x: number | null) => (x === null ? "—" : formatScore(x, 3));
  return (
    <div className="rounded-xl border border-border bg-card card-glow overflow-x-auto my-5">
      <table className="w-full text-xs font-mono tabular-nums">
        <caption className="sr-only">The yearly mean under three weightings.</caption>
        <thead className="border-b border-border">
          <tr>
            <th scope="col" className={`${th} pl-4 text-left`}>Year</th>
            <th scope="col" className={`${th} text-right`}>Headline</th>
            <th scope="col" className={`${th} text-right`}>Day</th>
            <th scope="col" className={`${th} pr-4 text-right`}>Outlet</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.year} className="border-b border-border/60 last:border-b-0">
              <th scope="row" className="px-2 pl-4 py-2.5 text-left font-normal text-text-primary">
                {r.year}
                {r.partial && <span className="text-text-tertiary"> so far</span>}
              </th>
              <td className="px-2 py-2.5 text-right text-text-primary">{v(r.stats.headlineWeighted)}</td>
              <td className="px-2 py-2.5 text-right text-text-primary">{v(r.stats.dayAveraged)}</td>
              <td className="px-2 pr-4 py-2.5 text-right text-text-primary">{v(r.stats.equalWeight)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function MethodologyPage() {
  const w = await weightingRows();
  // Compare the newest year with enough days (a few January days are not a
  // year) against the one before it.
  const latest = w.rows[w.rows.length - 1];
  const end = latest && latest.partial && latest.stats.days < MIN_DAYS_FOR_YEAR_CLAIM ? w.rows.length - 1 : w.rows.length;
  const [y0, y1] = [w.rows[end - 2], w.rows[end - 1]];
  const lower = (k: "headlineWeighted" | "dayAveraged" | "equalWeight") =>
    y0 && y1 && y0.stats[k] !== null && y1.stats[k] !== null && y1.stats[k]! < y0.stats[k]!;
  const allLower = lower("headlineWeighted") && lower("dayAveraged") && lower("equalWeight");
  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <SiteHeader
        className="mb-12"
        pageTitle="Methodology"
        tagline={
          <>
            Methodology &mdash; how raw headlines become a daily index:
            scoring, model choice, pipeline, and limitations.
          </>
        }
      />

      <div className="relative max-w-2xl mx-auto">
        <aside className="hidden xl:block absolute right-full top-0 bottom-0 mr-16 animate-in delay-2">
          <MethodologyToc sections={TOC_SECTIONS} />
        </aside>

        <div className="space-y-14">
        <p className="animate-in delay-1 font-serif italic text-xl sm:text-2xl text-text-secondary leading-snug">
          Every headline is scored for its{" "}
          <span className="text-text-primary">stance toward AI</span>&mdash;not
          the sentiment of its words. This page explains how, and where it
          falls short.
        </p>

        {/* 01 — How scoring works */}
        <section id="scoring" className="animate-in delay-2 scroll-mt-10">
          <SectionLabel>01 &middot; Scoring</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            How scoring works
          </h2>
          <div className="space-y-4 text-sm text-text-secondary leading-relaxed">
            <p>
              {SCORER_NAME} (<Mono>{SCORER_MODEL_ID}</Mono>) reads each
              headline and scores its stance toward AI on a scale from{" "}
              <span className="text-negative">−1.0 (anti-AI)</span> to{" "}
              <span className="text-positive">+1.0 (pro-AI)</span>. It scores
              the title and summary together &mdash; summaries carry context
              that titles drop &mdash; and also judges whether AI is actually
              the subject. A phone review or market wrap that mentions AI in
              passing is kept on record but left out of the index. The
              same call also gives a one-line reason for the score, shown
              under each headline on the day pages and included in the
              dataset; the few headlines scored by the lexicon fallback
              have none. The reason is the model&rsquo;s own wording, not
              the outlet&rsquo;s: in an audit of 180 published reasons,
              about one in ten added a small detail the headline and summary
              did not state, none of them misleading about the story. A
              day&rsquo;s index value is the mean across that day&rsquo;s
              headlines; scores within ±0.05 of zero count as neutral in the
              daily tallies.
            </p>
            <p>
              Stance is not word valence, and the distinction does the real
              work:
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 mt-5">
            <div className="rounded-xl border border-border bg-card card-glow p-4 sm:p-5">
              <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-positive mb-2">
                Scores positive
              </p>
              <p className="font-serif italic text-base sm:text-lg text-text-primary leading-snug mb-2">
                &ldquo;Anthropic Wins Court Order Pausing Ban&rdquo;
              </p>
              <p className="text-xs text-text-secondary leading-relaxed">
                A win for an AI company &mdash; even though &ldquo;ban&rdquo;
                and &ldquo;court&rdquo; sound negative.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card card-glow p-4 sm:p-5">
              <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-negative mb-2">
                Scores negative
              </p>
              <p className="font-serif italic text-base sm:text-lg text-text-primary leading-snug mb-2">
                &ldquo;AI Replaces 500 Jobs&rdquo;
              </p>
              <p className="text-xs text-text-secondary leading-relaxed">
                Negative for AI sentiment, even though it demonstrates AI
                capability.
              </p>
            </div>
          </div>

          <p className="text-sm text-text-secondary leading-relaxed mt-5">
            Funding rounds, launches, and breakthroughs generally score
            positive; bans, lawsuits, safety failures, and job losses generally
            score negative; neutral reporting lands near zero.
          </p>

          <p className="text-sm text-text-secondary leading-relaxed mt-4">
            The daily mean is{" "}
            <span className="text-text-primary">headline-weighted</span>: every
            headline counts once, so an outlet that publishes more moves that
            day&rsquo;s index more. That is deliberate &mdash; the index
            measures the tone of AI coverage as it actually lands, volume
            included &mdash; but it means a shift can come from who published,
            not only from what changed. The per-source means on the{" "}
            <Link href="/leaderboard" className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2">
              leaderboard
            </Link>{" "}
            are the volume-neutral view.
          </p>
        </section>

        {/* 02 — Why an LLM instead of a lexicon */}
        <section id="model-choice" className="animate-in delay-3 scroll-mt-10">
          <SectionLabel>02 &middot; Model choice</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            Why an LLM instead of a lexicon
          </h2>
          <div className="space-y-4 text-sm text-text-secondary leading-relaxed">
            <p>
              The index did not start with Claude. The first scorer was VADER,
              a lexicon-based sentiment analyzer, patched with hand-built
              dictionaries of domain adjustments &mdash; boosts for words like
              &ldquo;breakthrough&rdquo; and &ldquo;funding&rdquo;, penalties
              for &ldquo;lawsuit&rdquo; and &ldquo;existential risk&rdquo;.
            </p>
            <p>
              It kept failing in ways no dictionary could patch. Tested against
              Claude on the same headlines, VADER agreed on direction only{" "}
              <span className="text-text-primary">62% of the time</span>. Three
              failure modes accounted for most of the gap:
            </p>
          </div>

          <ul className="space-y-3 my-5">
            {FAILURE_MODES.map((f) => (
              <li key={f.n} className="flex gap-3">
                <span
                  className="text-accent font-mono text-[10px] leading-[1.7rem] tracking-[0.18em] select-none shrink-0"
                  aria-hidden="true"
                >
                  {f.n}
                </span>
                <p className="text-sm text-text-secondary leading-relaxed">
                  <span className="text-text-primary">{f.title}</span> {f.body}
                </p>
              </li>
            ))}
          </ul>

          <p className="text-sm text-text-secondary leading-relaxed">
            So Claude became the primary scorer. At about 1,800 new headlines
            a month, that costs{" "}
            <span className="text-text-primary">roughly $5 a month</span> in
            API calls. VADER never left, though: its compound score is still computed
            for every headline and stored as <Mono>score_raw</Mono>, and it
            remains the fallback &mdash; now with word-boundary regexes for
            terms like &ldquo;ban&rdquo; &mdash; whenever the API key is
            missing or a request fails. Every row records which scorer produced
            it in a <Mono>scored_by</Mono> field, so scorer changes can be
            audited later. When the scorer moved from Haiku 4.5 to Haiku 5.5
            in October 2026, the entire history was rescored with the new
            model so the series has no seam; on a 300-headline check against
            Claude Opus 5.5 as a reference, Haiku 5.5 tracked it more closely
            than the old scores did.
          </p>

          <p className="text-sm text-text-secondary leading-relaxed mt-4">
            In December 2026 the scorer moved from Haiku 5.5 to Opus 5.5, and
            the entire history was rescored again. The choice was made on a
            120-headline sample scored against a blind reference from three
            independent Claude Fable 5.2 raters: Opus 5.5&rsquo;s mean
            absolute error was{" "}
            <span className="text-text-primary">0.05 versus 0.10</span> for
            Haiku 5.5, and Opus dropped none of the real AI stories as
            off-topic, where Haiku dropped 3 of 109. The reference set is
            published in the repository at{" "}
            <a
              href="https://github.com/bradshroyer/aisentimentindex/blob/main/data/eval/gold-2026-12.json"
              className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
              target="_blank"
              rel="noopener noreferrer"
            >
              data/eval/gold-2026-12.json
            </a>
            . A headline the model&rsquo;s safety filter declines is scored
            by Claude Haiku 5.5 instead; <Mono>scored_by</Mono> records which
            model scored each row.
          </p>
          <p className="text-sm text-text-secondary leading-relaxed mt-4">
            The December rescore covered 33,590 headlines. The average daily
            reading rose by about 0.04, from +0.03 to +0.07; the old and new
            daily series correlate at 0.97, and 1.8% of headlines changed
            sign. Every outlet moved up by between 0.03 and 0.06, and their
            order held apart from Wired and the BBC trading ninth and tenth.
            856 stories that had been set aside as off-topic came back into
            the index and 328 were newly set aside. In a blind check of 90
            of the largest score changes, two raters preferred the new score
            163 times and the old one 8 times. The relevance changes are
            less clear-cut: raters agreed with 43 of 50 sampled removals but
            only about half of 50 sampled additions, nearly all of which
            they called borderline, so the index now leans toward including
            stories where AI is one subject among several.
          </p>

          <h3 id="name-swap" className="font-serif text-xl tracking-tight mt-8 mb-3 scroll-mt-10">
            Does Claude favor its own maker?
          </h3>
          <div className="space-y-4 text-sm text-text-secondary leading-relaxed">
            <p>
              Slightly. Claude is made by Anthropic, one of the companies in the
              news it scores. On December 16, 2026 we took 600 headlines that
              name Anthropic or OpenAI but not both, swapped the two
              companies&rsquo; names, products and people, and scored each
              version with the same model and prompt the index uses. The same
              story scored{" "}
              <span className="text-text-primary">0.015 higher as an Anthropic story</span>{" "}
              (95% interval 0.009 to 0.020, on the &minus;1 to +1 scale). Two
              thirds of the stories scored the same both ways; 143 scored higher
              for Anthropic and 59 for OpenAI.
            </p>
            <p>
              That is about a seventh of the 2026 gap between stories naming
              only Anthropic and stories naming only OpenAI, and it moves the
              2026 index by about 0.002. No correction is applied. Read a
              difference of 0.02 or less between the two companies as no
              difference.
            </p>
            <p>
              The test does not show why. It could be favoritism, or what the
              model has learned about each company from past coverage. Nor can
              swapping names reveal whether Claude is easier on the kinds of
              stories Anthropic tends to be in; that would take a scorer from
              another company. The scores are in{" "}
              <a
                href="https://github.com/bradshroyer/aisentimentindex/blob/main/data/eval/name-swap-2026-12.json"
                className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
                target="_blank"
                rel="noopener noreferrer"
              >
                data/eval/name-swap-2026-12.json
              </a>
              .
            </p>
          </div>
        </section>

        {/* 03 — The pipeline */}
        <section id="pipeline" className="animate-in delay-4 scroll-mt-10">
          <SectionLabel>03 &middot; Pipeline</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            From feed to chart
          </h2>
          <p className="text-sm text-text-secondary leading-relaxed">
            A GitHub Actions cron runs several times a day. It pulls{" "}
            {ACTIVE_SOURCE_COUNT}{" "}RSS feeds, keeps headlines that match an AI
            keyword filter, dedupes against everything already stored, and
            scores only what is new &mdash; dropping any the scorer judges
            not really about AI. Headlines and daily aggregates &mdash;
            mean, counts, per-source breakdowns &mdash; are upserted into two
            Supabase tables. The run then tells the Next.js site to refresh,
            so pages and the API show new data a minute or two later; cached
            pages also expire on their own every six hours.
          </p>

          <div className="rounded-xl border border-border bg-card card-glow p-5 my-5">
            <ol className="flex flex-col sm:flex-row sm:items-stretch gap-3 sm:gap-2">
              {PIPELINE.map((p, i) => (
                <li
                  key={p.step}
                  className="flex flex-col sm:flex-row items-center gap-3 sm:gap-2 sm:flex-1"
                >
                  <div className="text-center sm:flex-1">
                    <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-text-primary">
                      {p.step}
                    </p>
                    <p className="text-[10px] font-mono text-text-tertiary mt-1">
                      {p.detail}
                    </p>
                  </div>
                  {i < PIPELINE.length - 1 && (
                    <span
                      className="text-accent/70 font-mono text-xs select-none"
                      aria-hidden="true"
                    >
                      <span className="hidden sm:inline">&rarr;</span>
                      <span className="sm:hidden">&darr;</span>
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </div>

          <p className="text-sm text-text-secondary leading-relaxed">
            No queue, no inference servers, nothing to babysit: a cron job, one
            Python script, a Postgres database, and a static site.
          </p>
        </section>

        {/* 04 — Sources */}
        <section id="sources" className="animate-in delay-5 scroll-mt-10">
          <SectionLabel>04 &middot; Sources</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            What gets read
          </h2>
          <p className="text-sm text-text-secondary leading-relaxed">
            {ACTIVE_SOURCE_COUNT} outlets, spanning general tech press, business
            desks, and AI-specific verticals. The list lives in a single{" "}
            <Mono>sources.json</Mono> consumed by both the Python ingester and
            this site &mdash; including the grid below.
          </p>

          <ul className="flex flex-wrap gap-2 my-5">
            {activeSources.map((s) => (
              <li
                key={s.name}
                className="text-[11px] font-mono text-text-secondary border border-border bg-card rounded-lg px-3 py-1.5"
              >
                {s.name}
              </li>
            ))}
          </ul>

          <p className="text-sm text-text-secondary leading-relaxed">
            Feeds are fetched in full on every run; a headline enters the index
            only if it matches the AI keyword filter and the scorer agrees AI
            is what the story is about.
          </p>
        </section>

        {/* 05 — Collection eras */}
        <section id="collection-eras" className="animate-in delay-5 scroll-mt-10">
          <SectionLabel>05 &middot; Collection eras</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            Two ways the headlines were collected
          </h2>
          <p className="text-sm text-text-secondary leading-relaxed">
            The series starts on January 1, 2025, but live collection did not.
            Headlines dated January 1, 2025 through April 22, 2026 were
            collected after the fact, in March and April 2026, from a
            news-search API (NewsAPI.ai). Live collection from each
            outlet&rsquo;s RSS feed (its technology section where it has one)
            began on March 25, 2026, and has
            been the only source since April 23; May 2026 is the first month
            collected entirely live. Of the{" "}
            <span className="text-text-primary">29,820</span> headlines in the
            index as of December 2, 2026,{" "}
            <span className="text-text-primary">17,326 (58%)</span> came from
            the backfill.
          </p>

          <ol className="grid sm:grid-cols-3 gap-3 my-5">
            {COLLECTION_ERAS.map((e) => (
              <li
                key={e.label}
                className="rounded-xl border border-border bg-card card-glow p-4"
              >
                <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-text-primary mb-1.5">
                  {e.label}
                </p>
                <p className="text-sm text-text-primary leading-snug">{e.span}</p>
                <p className="text-xs text-text-tertiary leading-relaxed mt-1">
                  {e.detail}
                </p>
              </li>
            ))}
          </ol>

          <div className="space-y-4 text-sm text-text-secondary leading-relaxed">
            <p>
              The two methods differ in two ways. They pick different stories: the backfill searched each
              outlet&rsquo;s whole website (nytimes.com, bbc.com,
              bloomberg.com and so on) for AI terms, while RSS sees only what
              the outlet&rsquo;s feed carries. And the scorer reads
              different text: backfill headlines were scored on the title plus
              the first 500 characters of the article, RSS headlines on the
              title plus the feed&rsquo;s short description. The model and the
              prompt are the same. The text turns out not to matter: 240 stories
              were collected by both methods, and scored from the two texts
              they differ by −0.009 on average (95% interval −0.024 to
              +0.006); about half got exactly the same score. The difference
              is in which stories each method found.
            </p>
            <p>
              From March 8, the earliest date on an RSS-collected headline,
              to April 22, when the backfill ends, there were 161 outlet-days
              on which both methods collected different headlines from the same
              outlet (499 from the backfill, 847 from RSS). Compared within each
              outlet and day, RSS headlines read{" "}
              <span className="text-text-primary">0.08 higher</span>{" "}
              on average, with a 95% interval of +0.02 to +0.14: searching an
              outlet&rsquo;s whole site turned up more critical stories than its
              feed carries. The raw averages over the same span (+0.03
              backfill, +0.11 RSS) overstate the gap, partly because Bloomberg,
              which reads positive, makes up more of the RSS sample.
            </p>
            <p>
              All of 2025 comes from the backfill and most of 2026 from live
              RSS, so a change between the two years mixes a change in coverage
              with a change in method. If the gap above holds beyond those
              weeks, it lifts the RSS readings: it makes 2026 look more
              positive next to 2025, so it would hide part of a decline rather
              than create one. Within the backfill alone, the headline-weighted
              average was +0.171 for January 1 &ndash; April 22, 2025 and
              +0.044 for the same weeks of 2026. Treat comparisons across
              spring 2026 as approximate all the same. The chart shades the
              backfill era when the range reaches back that far, and the{" "}
              <a
                href="https://github.com/bradshroyer/aisentimentindex/tree/main/data/export"
                className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
                target="_blank"
                rel="noopener noreferrer"
              >
                dataset
              </a>{" "}
              marks each headline&rsquo;s method in a <Mono>collection</Mono>{" "}
              column, so you can compare like with like. These figures use the
              current model&rsquo;s scores; a future rescore would move them
              slightly.
            </p>
            <p>
              Each story counts once. Until December 2026 a story could be
              stored twice: when an outlet edited a headline after publishing,
              collection saved each wording, and in March and April some
              stories arrived through both methods. On December 2, 2026, 1,178
              such duplicates (same outlet, same article URL, within a day)
              were removed, keeping the live RSS copy and the first wording;
              the daily index moved by at most 0.07 on any day and 0.007 in
              any month. New edits of a stored story are now skipped at
              collection.
            </p>
          </div>
        </section>

        {/* 06 — Weighting */}
        <section id="weighting" className="animate-in delay-5 scroll-mt-10">
          <SectionLabel>06 &middot; Weighting</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            Every headline counts once
          </h2>
          <p className="text-sm text-text-secondary leading-relaxed">
            The index is headline-weighted: a day&rsquo;s reading is the average
            of its headlines, so an outlet that publishes more about AI moves
            it more. Bloomberg, which reads more positive than most, supplies
            a large share of the headlines. To check that volume is not what
            drives a trend, the long-range pages also give two other
            weightings: <span className="text-text-primary">day-averaged</span>,
            where every day counts once, and{" "}
            <span className="text-text-primary">equal weight by outlet</span>,
            where every outlet with at least {EQUAL_WEIGHT_MIN_HEADLINES}{" "}
            headlines in the period counts once.
          </p>
          {w.rows.length > 0 && <WeightingTable rows={w.rows} />}
          {w.through && (
            <p className="text-sm text-text-secondary leading-relaxed">
              Through {longDate(w.through)}, the last complete day.
              {y0 && y1 && allLower && (
                <>
                  {" "}All three weightings are lower in {y1.year} than in{" "}
                  {y0.year}, so the drop is not an artifact of one outlet&rsquo;s
                  volume (it does cross the change in collection method described
                  above).
                </>
              )}{" "}
              Copy that quotes a number names its weighting.
            </p>
          )}
        </section>

        {/* 07 — Data */}
        <section id="data" className="animate-in delay-5 scroll-mt-10">
          <SectionLabel>07 &middot; Data</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            Take the data
          </h2>
          <p className="text-sm text-text-secondary leading-relaxed">
            The full dataset &mdash; every scored headline and every daily
            aggregate since January 2025, with a column marking how each
            headline was collected &mdash; is exported weekly to the
            repository as JSON and CSV, free to use with attribution:{" "}
            <a
              href="https://github.com/bradshroyer/aisentimentindex/tree/main/data/export"
              className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
              target="_blank"
              rel="noopener noreferrer"
            >
              data/export on GitHub
            </a>
            . <Mono>daily_scores.json</Mono> is the index itself;{" "}
            <Mono>headlines.csv</Mono> has every row behind it.
          </p>
          <p className="text-sm text-text-secondary leading-relaxed mt-4">
            For the live series there is a free JSON API, a CSV endpoint and
            an RSS feed &mdash; no key required. Endpoints, fields and
            citation details are on the{" "}
            <Link href="/data" className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2">
              Data &amp; API page
            </Link>
            .
          </p>
        </section>

        {/* 08 — Limitations */}
        <section id="limitations" className="animate-in delay-5 scroll-mt-10">
          <SectionLabel>08 &middot; Limitations</SectionLabel>
          <h2 className="font-serif text-2xl sm:text-3xl tracking-tight mb-4">
            Honest limitations
          </h2>
          <ul className="space-y-5">
            {LIMITATIONS.map((l) => (
              <li key={l.title}>
                <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-text-primary mb-1.5">
                  {l.title}
                </p>
                <p className="text-sm text-text-secondary leading-relaxed">
                  {l.body}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <p className="animate-in delay-5 text-xs text-text-tertiary leading-relaxed">
          The AI Sentiment Index is not affiliated with other indexes, surveys
          or products that use a similar name.
        </p>
        </div>
      </div>

      <MethodologyFooter
        totalHeadlines={w.total}
        daysTracked={w.days}
        firstDate={w.first}
        lastDate={w.last}
      />
    </main>
  );
}
