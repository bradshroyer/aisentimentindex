import type { Metadata } from "next";
import Link from "next/link";
import { getDailyScores } from "@/lib/data";
import { longDate } from "@/lib/format";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { ORG, PERSON, PERSON_REF, SCORER_NAME, SITE_NAME, SITE_URL, pageMeta, vdUrl } from "@/lib/site";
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

const PATH = "/about";
const DESCRIPTION = `Who runs the ${SITE_NAME}, why it exists, how it stays independent, and every change to its sources, collection and scoring model.`;

export const metadata: Metadata = pageMeta({ title: "About", description: DESCRIPTION, path: PATH });

const CRUMBS: Crumb[] = [{ label: "Dashboard", href: "/" }, { label: "About" }];
const REPO = "https://github.com/bradshroyer/aisentimentindex";

// Changes that affect the numbers, newest first. Dates come from the
// repository history; see /methodology#collection-eras for the eras.
const CHANGELOG: { date: string; title: string; body: React.ReactNode }[] = [
  {
    date: "2026-12-02",
    title: "Duplicate headlines removed",
    body: (
      <>
        1,178 stories stored twice (an edited headline saved once per wording, or a story both collection
        methods found) were removed and the daily index rebuilt; new edits of a stored story are now skipped.
        The same day the methodology page began documenting the backfill, which earlier copy had not
        disclosed.
      </>
    ),
  },
  {
    date: "2026-12-01",
    title: `Scoring model: ${SCORER_NAME}`,
    body: (
      <>
        Headlines are scored by Claude Opus 5.5, which also gives a one-line reason for each score. The
        whole history was rescored so the series has no seam. VentureBeat&rsquo;s rows were removed from the
        history the same day.
      </>
    ),
  },
  {
    date: "2026-10-09",
    title: "Relevance check; VentureBeat retired",
    body: (
      <>
        Scoring moved to Claude Haiku 5.5, which also judges whether a story is really about AI; stories that
        are not are kept in the dataset but left out of the index. History was rescored. VentureBeat AI was
        retired after its feed froze on September 3, 2026.
      </>
    ),
  },
  {
    date: "2026-04-23",
    title: "Live RSS only",
    body: <>The backfill&rsquo;s last headlines are dated April 22, 2026. Every headline since comes from RSS.</>,
  },
  {
    date: "2026-03-31",
    title: "Model scoring",
    body: (
      <>
        Claude (then Haiku) replaced a word-list scorer, which stays on as a fallback when the model call fails.
      </>
    ),
  },
  {
    date: "2026-03-25",
    title: "Live collection begins",
    body: (
      <>
        The index starts reading each outlet&rsquo;s RSS feed several times a day. Headlines dated January 1,
        2025 to April 22, 2026 were collected after the fact, in March and April 2026, from a news-search
        API (NewsAPI.ai).
      </>
    ),
  },
];

export default async function AboutPage() {
  const dailyScores = await getDailyScores();
  const totalHeadlines = dailyScores.reduce((sum, d) => sum + d.count, 0);
  const firstDate = dailyScores[0]?.date ?? "";

  const profile = {
    "@context": "https://schema.org",
    "@graph": [
      PERSON,
      ORG,
      {
        "@type": "ProfilePage",
        "@id": `${SITE_URL}${PATH}`,
        url: `${SITE_URL}${PATH}`,
        name: `About the ${SITE_NAME}`,
        mainEntity: PERSON_REF,
        isPartOf: { "@id": `${SITE_URL}/#website` },
      },
    ],
  };

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, PATH)} />
      <JsonLd data={profile} />
      <SiteHeader className="mb-10" ownHeading tagline={<>About &mdash; who runs the index, and why.</>} />

      <article className="max-w-2xl mx-auto space-y-14">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">About the {SITE_NAME}</h1>
          <p className="font-serif italic text-xl sm:text-2xl text-text-secondary leading-snug">
            A daily measure of how {ACTIVE_SOURCE_COUNT} major news outlets cover AI &mdash;{" "}
            <span className="text-text-primary">what they publish, not what people think</span>.
          </p>
        </header>

        <section className="animate-in delay-1 space-y-4 text-sm text-text-secondary leading-relaxed">
          <SectionLabel>What and why</SectionLabel>
          <SectionHeading>What this is</SectionHeading>
          <p>
            Headlines about AI from {ACTIVE_SOURCE_COUNT} outlets, from the New York Times to TechCrunch, are each
            scored for their stance toward AI, from −1 (critical) to +1 (positive). The daily average is the index. Polls
            ask people what they think of AI; nobody was measuring, day by day and outlet by outlet, what the
            news itself says. This does.
          </p>
          <p>
            {firstDate && (
              <>
                The series runs from {longDate(firstDate)} and now holds{" "}
                {totalHeadlines.toLocaleString("en-US")} scored headlines.{" "}
              </>
            )}
            The <Link href="/methodology" className={LINK_CLASS}>methodology</Link> explains how scores are made and
            where they fall short; the <Link href="/data" className={LINK_CLASS}>data page</Link> has the free API and
            the full dataset.
          </p>
        </section>

        <section className="animate-in delay-2 space-y-4 text-sm text-text-secondary leading-relaxed">
          <SectionLabel>Who</SectionLabel>
          <SectionHeading>Who runs it</SectionHeading>
          <p>
            Built and run by{" "}
            <a href={vdUrl("/", "about")} className={LINK_CLASS} target="_blank" rel="noopener">
              Veteran Design
            </a>
            , a one-person product design practice in Scottsdale, Arizona. Its founder, Brad Shroyer, is a principal
            product designer with 15+ years in defense and enterprise software and a U.S. Army veteran.
          </p>
        </section>

        <section className="animate-in delay-2 space-y-4 text-sm text-text-secondary leading-relaxed">
          <SectionLabel>Independence</SectionLabel>
          <SectionHeading>Who pays, and who sees it first</SectionHeading>
          <p>
            No outlet, AI company or sponsor funds, reviews or sees the index before it is published. Scores come
            from a model and are published unedited; the only hand-written annotations on the data are short labels
            on a few notable days. The{" "}
            <a href={REPO} className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
              code
            </a>
            , the prompt and every scored headline are public. The scoring model is made by Anthropic, one of the
            AI companies the coverage is about; the API calls are paid for like any other customer&rsquo;s, and
            Anthropic has no say in the index. We tested whether the model favors its maker and found a small
            effect;{" "}
            <Link href="/methodology#name-swap" className={LINK_CLASS}>
              the methodology has the result
            </Link>
            .
          </p>
        </section>

        <section className="animate-in delay-3">
          <SectionLabel>Changelog</SectionLabel>
          <SectionHeading>Changes that affect the numbers</SectionHeading>
          <ol className="rounded-xl border border-border bg-card card-glow overflow-hidden">
            {CHANGELOG.map((c) => (
              <li key={c.date} className="px-4 py-3 border-b border-border/60 last:border-b-0 sm:grid sm:grid-cols-[8.5rem_1fr] sm:gap-4">
                <time dateTime={c.date} className="block text-[11px] font-mono text-text-tertiary pt-0.5">
                  {longDate(c.date)}
                </time>
                <div>
                  <p className="text-sm text-text-primary">{c.title}</p>
                  <p className="text-xs text-text-secondary leading-relaxed mt-1">{c.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="animate-in delay-4 space-y-4 text-sm text-text-secondary leading-relaxed">
          <SectionLabel>Corrections</SectionLabel>
          <SectionHeading>Corrections and contact</SectionHeading>
          <p>
            Found a wrong score, a missing outlet or a mistake on a page?{" "}
            <a href={`${REPO}/issues`} className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
              Open an issue on GitHub
            </a>
            . Corrections that change the numbers are listed in the changelog above. For anything else, get in
            touch through{" "}
            <a href={vdUrl("/", "about")} className={LINK_CLASS} target="_blank" rel="noopener">
              veterandesign.com
            </a>
            .
          </p>
          <p>
            This site is not affiliated with other indexes, surveys or products that use a similar name.
          </p>
        </section>

        <p className="animate-in delay-5 text-sm text-text-secondary leading-relaxed border-t border-border/70 pt-6">
          Building something with AI in it? Veteran Design helps teams{" "}
          <a href={vdUrl("/ai-integration", "about")} className={LINK_CLASS} target="_blank" rel="noopener">
            design AI features people can trust
          </a>
          .
        </p>
      </article>

      <MethodologyFooter
        totalHeadlines={totalHeadlines}
        daysTracked={dailyScores.length}
        firstDate={firstDate}
        lastDate={dailyScores[dailyScores.length - 1]?.date ?? ""}
      />
    </main>
  );
}
