import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { LINK_CLASS } from "@/components/content";

// Rendered when /day/<date> is not a valid date or has no data, so a bad day
// URL gets the site's nav and a single h1 rather than a bare 404.
export default function DayNotFound() {
  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <SiteHeader
        className="mb-12"
        ownHeading
        tagline={<>How positive or negative are major news outlets when they write about AI?</>}
      />
      <div className="max-w-2xl mx-auto pb-24">
        <p className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-tertiary mb-3">
          404
        </p>
        <h1 className="font-serif text-3xl sm:text-4xl tracking-tight mb-4">
          No reading for that day
        </h1>
        <p className="text-sm text-text-secondary leading-relaxed">
          Day pages live at <span className="font-mono">/day/YYYY-MM-DD</span>{" "}
          and exist only for days the index has headlines for. Pick a day from
          the{" "}
          <Link href="/monthly" className={LINK_CLASS}>
            monthly recaps
          </Link>{" "}
          or go back to the{" "}
          <Link href="/" className={LINK_CLASS}>
            dashboard
          </Link>
          .
        </p>
      </div>
    </main>
  );
}
