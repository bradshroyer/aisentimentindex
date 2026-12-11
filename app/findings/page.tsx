import type { Metadata } from "next";
import Link from "next/link";
import { getDailyScores } from "@/lib/data";
import { lastCompleteDay, utcToday } from "@/lib/api";
import { formatScore, longDate } from "@/lib/format";
import { metaDescription } from "@/lib/recaps";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { SCORER_NAME, SITE_URL, pageMeta } from "@/lib/site";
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
import {
  RECENT_DAYS,
  buildFindings,
  computeFindings,
  eraCaveat,
  rankedOutlets,
  toneWords,
  type Findings,
} from "./findings";

// Findings: the index's headline numbers as dated, answer-shaped statements,
// plus the questions people ask about it. Every number is computed at render
// time (./findings.ts) through the last complete day, and each finding links
// to the page that shows it. No FAQPage markup: Google shows FAQ rich results
// only for government and health sites, so the text is what matters.
export const revalidate = 21600;

const TITLE = "Is News Coverage of AI Negative? Findings from 13 Outlets";
const H1 = "Findings: how 13 news outlets cover AI";
const PATH = "/findings";
const CRUMBS: Crumb[] = [{ label: "Dashboard", href: "/" }, { label: "Findings" }];

async function load(): Promise<Findings | null> {
  const dailyScores = await getDailyScores();
  const last = lastCompleteDay(dailyScores, utcToday());
  return last ? computeFindings(dailyScores, last.date) : null;
}

export async function generateMetadata(): Promise<Metadata> {
  const f = await load();
  const description = f
    ? metaDescription(buildFindings(f).map((x) => x.text))
    : `Dated findings from a daily index of how ${ACTIVE_SOURCE_COUNT} major news outlets cover AI.`;
  return { ...pageMeta({ title: TITLE, description, path: PATH }), title: { absolute: TITLE } };
}

function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="font-serif text-xl sm:text-2xl tracking-tight text-text-primary">{q}</h3>
      <div className="text-sm text-text-secondary leading-relaxed space-y-2">{children}</div>
    </div>
  );
}

export default async function FindingsPage() {
  const dailyScores = await getDailyScores();
  const f = await load();
  const findings = f ? buildFindings(f) : [];
  const asOf = f ? longDate(f.through) : "";

  const rows = f?.ranking.rows ?? [];
  const critical = rows.slice(-3).reverse();
  const positive = rows.slice(0, 3);
  const lead = findings.find((x) => x.id === "outlets-yoy");
  const prevYear = f ? f.year - 1 : 0;

  const webPage = f && {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${SITE_URL}${PATH}`,
    url: `${SITE_URL}${PATH}`,
    name: H1,
    dateModified: f.through,
    isPartOf: { "@id": `${SITE_URL}/#website` },
    about: { "@id": `${SITE_URL}/#dataset` },
  };

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, PATH)} />
      {webPage && <JsonLd data={webPage} />}
      <SiteHeader
        className="mb-10"
        ownHeading
        tagline={<>Findings &mdash; what the index shows, in dated numbers.</>}
      />

      <article className="max-w-3xl mx-auto space-y-14">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">{H1}</h1>
          {f ? (
            <p className="text-sm text-text-secondary leading-relaxed">
              Every number on this page is computed from the index through{" "}
              <time dateTime={f.through} className="text-text-primary">{asOf}</time>, the last complete day, and
              updates as new headlines arrive. Each finding links to the page that shows it (the dashboard and
              leaderboard also count today&rsquo;s partial day, so their figures can differ slightly). Scores run from −1
              (critical of AI) to +1 (positive about AI) and measure each headline&rsquo;s stance toward AI, as
              judged by {SCORER_NAME}.
            </p>
          ) : (
            <p className="text-sm text-text-secondary">Not enough data yet.</p>
          )}
        </header>

        {findings.length > 0 && (
          <section className="animate-in delay-1" aria-labelledby="key-findings">
            <SectionLabel>As of {asOf}</SectionLabel>
            <SectionHeading>
              <span id="key-findings">Key findings</span>
            </SectionHeading>
            <ol className="space-y-3">
              {findings.map((x, i) => (
                <li
                  key={x.id}
                  id={x.id}
                  className="rounded-xl border border-border bg-card card-glow px-5 py-4 flex gap-4 scroll-mt-10"
                >
                  <span className="font-mono text-xs text-text-tertiary tabular-nums pt-0.5" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div className="space-y-2 min-w-0">
                    <p className={`leading-relaxed ${i === 0 ? "font-serif text-lg sm:text-xl text-text-primary leading-snug" : "text-sm text-text-primary"}`}>
                      {x.text}
                    </p>
                    <p className="text-[11px] font-mono text-text-tertiary">
                      Source:{" "}
                      <Link prefetch={false} href={x.href} className={LINK_CLASS}>
                        {x.linkLabel}
                      </Link>
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {f && (
          <section className="animate-in delay-2 space-y-10" aria-labelledby="questions">
            <div>
              <SectionLabel>Questions</SectionLabel>
              <SectionHeading>
                <span id="questions">Common questions</span>
              </SectionHeading>
            </div>

            {f.recent.headlineWeighted !== null && (
              <Faq q="Is news coverage of AI negative?">
                <p>
                  As of {asOf}, the {ACTIVE_SOURCE_COUNT} outlets&rsquo; AI headlines averaged{" "}
                  {formatScore(f.recent.headlineWeighted)} on a −1 to +1 scale over the previous {RECENT_DAYS} days:{" "}
                  {toneWords(f.recent.headlineWeighted)} on average.
                  {f.prev?.headlineWeighted != null && f.yearStats.headlineWeighted !== null && (
                    <>
                      {" "}For the year, {f.year}
                      {f.yearPartial ? " so far" : ""} averages {formatScore(f.yearStats.headlineWeighted)} against{" "}
                      {formatScore(f.prev.headlineWeighted)} for {prevYear}
                      {f.checks ? " (a comparison that crosses a change in how headlines were collected; see below)" : ""}.
                    </>
                  )}
                </p>
                {rows.length >= 2 && (
                  <p>
                    It depends heavily on the outlet. Over the past year {critical[0].source} averaged{" "}
                    {formatScore(critical[0].mean)} and {positive[0].source} {formatScore(positive[0].mean)}.
                    {f.yearStats.equalWeight !== null && f.yearStats.headlineWeighted !== null && (
                      <>
                        {" "}Counting each outlet once rather than each headline, {f.year}
                        {f.yearPartial ? " so far" : ""} reads {formatScore(f.yearStats.equalWeight)} instead of{" "}
                        {formatScore(f.yearStats.headlineWeighted)}.
                      </>
                    )}
                  </p>
                )}
              </Faq>
            )}

            {rows.length >= 2 && (
              <Faq q="Which news outlet is most critical of AI?">
                <p>
                  As of {asOf}, {critical[0].source}: over the past year its AI headlines averaged{" "}
                  {formatScore(critical[0].mean)} across {critical[0].count.toLocaleString("en-US")} headlines, the
                  lowest of the {rankedOutlets(rows.length)}.
                  {critical.length >= 3 && (
                    <>
                      {" "}{critical[1].source} ({formatScore(critical[1].mean)}) and {critical[2].source} (
                      {formatScore(critical[2].mean)}) come next.
                    </>
                  )}
                </p>
                <p>
                  That measures the stance toward AI in each outlet&rsquo;s AI headlines, which reflects the stories
                  it chooses and how it frames them &mdash; not the quality or fairness of its journalism. The{" "}
                  <Link href="/leaderboard" className={LINK_CLASS}>leaderboard</Link> ranks all {ACTIVE_SOURCE_COUNT}{" "}
                  over other ranges.
                </p>
              </Faq>
            )}

            {rows.length >= 2 && (
              <Faq q="Which news outlet is most positive about AI?">
                <p>
                  As of {asOf}, {positive[0].source}: over the past year its AI headlines averaged{" "}
                  {formatScore(positive[0].mean)} across {positive[0].count.toLocaleString("en-US")} headlines.
                  {positive.length >= 3 && (
                    <>
                      {" "}{positive[1].source} ({formatScore(positive[1].mean)}) and {positive[2].source} (
                      {formatScore(positive[2].mean)}) follow.
                    </>
                  )}
                </p>
              </Faq>
            )}

            {lead && (
              <Faq q="Has coverage of AI become more negative?">
                <p>
                  {f.outlets &&
                  f.outlets.lower > f.outlets.higher &&
                  f.prev?.headlineWeighted != null &&
                  f.yearStats.headlineWeighted !== null &&
                  f.yearStats.headlineWeighted < f.prev.headlineWeighted
                    ? `As of ${asOf}, yes. `
                    : `As of ${asOf}: `}
                  {lead.text}
                </p>
                <p>
                  The robustness table on the{" "}
                  <Link prefetch={false} href={`/year/${f.year}#checks`} className={LINK_CLASS}>
                    {f.year} page
                  </Link>{" "}
                  shows each comparison, and the{" "}
                  <Link href="/methodology#collection-eras" className={LINK_CLASS}>methodology</Link> explains the
                  two collection methods.
                </p>
              </Faq>
            )}

            <Faq q="How is the sentiment scored?">
              <p>
                As of {asOf}, {f.total.count.toLocaleString("en-US")} headlines have each been scored by {SCORER_NAME}{" "}
                for their stance toward AI, from −1 (critical) to +1 (positive), reading the title and the
                outlet&rsquo;s summary. It scores the stance, not the tone of the words: a headline about an AI
                company winning a court order can score positive despite the legal vocabulary. Stories the model
                judges not to be about AI are left out, and scores within 0.05 of zero count as neutral. A day&rsquo;s
                reading is the average of its headlines. The{" "}
                <Link href="/methodology" className={LINK_CLASS}>methodology</Link> covers the prompt, the model
                choice and the limits.
              </p>
            </Faq>

            <Faq q="How is this different from opinion polls about AI?">
              <p>
                The index measures what {ACTIVE_SOURCE_COUNT} news outlets publish about AI &mdash;{" "}
                {f.total.count.toLocaleString("en-US")} headlines as of {asOf} &mdash; not what the public thinks.
                Surveys such as those from{" "}
                <a
                  href="https://www.pewresearch.org/topic/internet-technology/emerging-technology/artificial-intelligence/"
                  className={LINK_CLASS}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Pew Research Center
                </a>{" "}
                and{" "}
                <a
                  href="https://news.gallup.com/topic/artificial-intelligence.aspx"
                  className={LINK_CLASS}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Gallup
                </a>{" "}
                ask people directly. Coverage and opinion can move together or apart; this index is one input for
                comparing them, not a substitute for a poll.
              </p>
            </Faq>

            <Faq q="Can I use the data?">
              <p>
                Yes. As of {asOf} the free JSON and CSV API covers {f.total.days.toLocaleString("en-US")} days from{" "}
                {longDate(f.firstDate)}, with no key, and every scored headline is in a weekly dataset export under
                the MIT license. Please cite &ldquo;AI Sentiment Index (sentimentindex.ai)&rdquo; with the date your
                number refers to. Endpoints and fields are on the{" "}
                <Link href="/data" className={LINK_CLASS}>Data &amp; API page</Link>.
              </p>
            </Faq>
          </section>
        )}

        <p className="text-sm text-text-secondary leading-relaxed">
          Also from the index: <Link href="/neuralese" className={LINK_CLASS}>what is neuralese?</Link>, an
          explainer of AI models that reason in numbers instead of words, with a weekly count of how the tracked
          outlets cover whether people can still read AI reasoning.
        </p>

        {f?.checks && (
          <p className="text-xs text-text-secondary leading-relaxed border-l-2 border-accent/60 pl-3">
            <span className="text-text-primary">About the year-over-year numbers:</span> {eraCaveat(prevYear)} See{" "}
            <Link href="/methodology#collection-eras" className={LINK_CLASS}>collection eras</Link>.
          </p>
        )}
      </article>

      <MethodologyFooter
        totalHeadlines={dailyScores.reduce((sum, d) => sum + d.count, 0)}
        daysTracked={dailyScores.length}
        firstDate={dailyScores[0]?.date ?? ""}
        lastDate={dailyScores[dailyScores.length - 1]?.date ?? ""}
      />
    </main>
  );
}
