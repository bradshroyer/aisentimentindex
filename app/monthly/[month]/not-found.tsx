import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { LINK_CLASS } from "@/components/content";

// Rendered when /monthly/<month> is not a valid month or has no data, so a
// bad month URL gets the site's nav and a single h1 rather than a bare 404.
export default function MonthNotFound() {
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
          No recap for that month
        </h1>
        <p className="text-sm text-text-secondary leading-relaxed">
          Monthly recaps live at <span className="font-mono">/monthly/YYYY-MM</span>{" "}
          and exist only for months the index has data for. See{" "}
          <Link href="/monthly" className={LINK_CLASS}>
            every month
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
