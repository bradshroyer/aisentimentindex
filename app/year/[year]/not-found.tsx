import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { LINK_CLASS } from "@/components/content";

// Rendered when /year/<year> is not a year the index has data for, so a bad
// year URL gets the site's nav and a single h1 rather than a bare 404.
export default function YearNotFound() {
  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <SiteHeader
        className="mb-12"
        ownHeading
        tagline={<>How positive or negative are major news outlets when they write about AI?</>}
      />
      <div className="max-w-2xl mx-auto pb-24">
        <p className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-tertiary mb-3">404</p>
        <h1 className="font-serif text-3xl sm:text-4xl tracking-tight mb-4">No review for that year</h1>
        <p className="text-sm text-text-secondary leading-relaxed">
          Year pages live at <span className="font-mono">/year/YYYY</span> and exist only for years the index
          has data for, starting with <Link href="/year/2025" className={LINK_CLASS}>2025</Link>. See the{" "}
          <Link href="/monthly" className={LINK_CLASS}>monthly recaps</Link> or go back to the{" "}
          <Link href="/" className={LINK_CLASS}>dashboard</Link>.
        </p>
      </div>
    </main>
  );
}
