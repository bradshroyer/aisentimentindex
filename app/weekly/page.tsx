import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { longDate } from "@/lib/format";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { SITE_URL, pageMeta } from "@/lib/site";
import { previewEnabled, visibleNotes } from "@/lib/weekly";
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
import { WeekBars, WeeklyNoteList } from "@/components/weekly";

// Index of the weekly notes, newest first. Built from the files in
// data/weekly/ at build time (lib/weekly.ts): no database query, and a new
// note appears with the deploy that carries its file. Until a note is
// published the route is a 404, so nothing links to an empty page.

const TITLE = "Weekly notes: what the AI coverage contained";
const DESCRIPTION = `One note a week on how ${ACTIVE_SOURCE_COUNT} major news outlets covered AI: the week's sentiment reading, how it compares with the week before, and the stories behind it, each tied to a scored headline.`;

export const metadata: Metadata = {
  ...pageMeta({ title: TITLE, description: DESCRIPTION, path: "/weekly" }),
  // In local preview the list holds unpublished notes.
  ...(previewEnabled() ? { robots: { index: false, follow: false } } : {}),
};

const CRUMBS: Crumb[] = [{ label: "Dashboard", href: "/" }, { label: "Weekly" }];

export default function WeeklyIndexPage() {
  const notes = visibleNotes();
  if (notes.length === 0) notFound();

  const oldest = notes[notes.length - 1];
  const anyRetrospective = notes.some((n) => n.retrospectiveNote);

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, "/weekly")} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: TITLE,
          description: DESCRIPTION,
          url: `${SITE_URL}/weekly`,
          isPartOf: { "@id": `${SITE_URL}/#website` },
          mainEntity: {
            "@type": "ItemList",
            itemListElement: notes
              .filter((n) => n.published)
              .map((n, i) => ({
                "@type": "ListItem",
                position: i + 1,
                name: n.title,
                url: `${SITE_URL}/weekly/${n.week}`,
              })),
          },
        }}
      />
      <SiteHeader
        className="mb-10"
        ownHeading
        tagline={<>Weekly notes &mdash; the index, one week at a time.</>}
      />

      <div className="max-w-3xl mx-auto space-y-12">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">{TITLE}</h1>
          <p className="text-sm text-text-secondary leading-relaxed">
            One note for each week since {longDate(oldest.start)}, the first full week collected from the
            outlets&rsquo; RSS feeds alone. Each gives the week&rsquo;s reading, sets it beside the week before
            and goes through what the {ACTIVE_SOURCE_COUNT} outlets published, day by day, with every story
            tied to a scored headline.
          </p>
          <p className="text-sm text-text-secondary leading-relaxed">
            The notes are drafted by Claude from that week&rsquo;s data and checked by an automatic review;
            each one says how at the foot of its page.
            {anyRetrospective &&
              " A note written well after its week ended, from that week’s data rather than at the time, says so at the top."}{" "}
            A week runs Monday to Sunday (UTC). For the same numbers by month, see the{" "}
            <Link href="/monthly" className={LINK_CLASS}>
              monthly recaps
            </Link>
            .
          </p>
        </header>

        <section className="animate-in delay-1">
          <SectionLabel>Every week</SectionLabel>
          <WeekBars notes={notes} />
        </section>

        <section className="animate-in delay-2">
          <SectionLabel>Notes</SectionLabel>
          <SectionHeading>Week by week, newest first</SectionHeading>
          <WeeklyNoteList notes={notes} />
          <p className="mt-3 text-[11px] font-mono text-text-tertiary leading-relaxed">
            The figure beside each week is its headline-weighted mean on the −1 to +1 scale, then the change
            from the week before. A change under 0.02 counts as flat.
          </p>
        </section>
      </div>

      <MethodologyFooter />
    </main>
  );
}
