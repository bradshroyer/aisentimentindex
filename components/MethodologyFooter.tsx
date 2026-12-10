"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { PERSON, SCORER_MODEL_ID, SCORER_NAME, vdUrl } from "@/lib/site";
import { useSiteFlags } from "./SiteFlags";

interface MethodologyFooterProps {
  /**
   * The dataset's size and span. Pages built without the daily series (the
   * weekly notes, which read only local files) leave all four out, and the
   * footer drops the two figures that need them.
   */
  totalHeadlines?: number;
  daysTracked?: number;
  firstDate?: string;
  lastDate?: string;
  /**
   * Credit Veteran Design in the bottom line. Off by default: the dashboard
   * and the day and month pages are the neutral data surfaces and carry no
   * VD link. On for /about, /methodology, /data and /findings.
   */
  credit?: boolean;
}

const FOOT_LINK = "text-text-secondary hover:text-accent transition-colors";

function formatShortDate(dateStr: string, withYear = false): string {
  if (!dateStr) return "";
  const [year, month, day] = dateStr.split("-");
  const months = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const base = `${months[parseInt(month, 10)]} ${parseInt(day, 10)}`;
  return withYear ? `${base}, ${year}` : base;
}

export function MethodologyFooter({
  totalHeadlines,
  daysTracked,
  firstDate,
  lastDate,
  credit = false,
}: MethodologyFooterProps) {
  const onMethodology = usePathname() === "/methodology";
  const { weeklyNotes } = useSiteFlags();
  const META = [
    { label: "Model", value: SCORER_MODEL_ID },
    { label: "Scale", value: "−1.0 to +1.0" },
    { label: "Updates", value: "several times a day" },
    { label: "Fallback", value: "lexical scorer" },
  ];
  if (totalHeadlines !== undefined && daysTracked !== undefined && firstDate && lastDate) {
    const spansYears = firstDate.slice(0, 4) !== lastDate.slice(0, 4);
    META.push(
      { label: "Headlines", value: totalHeadlines.toLocaleString() },
      {
        label: "Coverage",
        // Once the dataset spans a year boundary, a bare "Jan 1" on the start
        // reads as the end date's year and understates the range.
        value: `${daysTracked} days · ${formatShortDate(firstDate, spansYears)} – ${formatShortDate(lastDate, true)}`,
      }
    );
  }
  return (
    <footer className="animate-in delay-5 pt-20 pb-12">
      <div
        className="flex items-center justify-center gap-5 mb-12"
        aria-hidden="true"
      >
        <span className="h-px flex-1 bg-border" />
        <span className="font-serif text-accent/70 text-lg leading-none select-none">
          ✦
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>

      <p className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-tertiary text-center mb-5">
        Methodology
      </p>

      <p className="font-serif italic text-lg sm:text-xl md:text-2xl text-text-secondary text-center leading-snug mb-10">
        Each headline is scored by {SCORER_NAME} for its{" "}
        <span className="text-text-primary">stance toward AI</span>&mdash;not
        word sentiment.
      </p>

      <div className="flex flex-wrap justify-center gap-x-7 gap-y-3 mb-6">
        {META.map((m) => (
          <span
            key={m.label}
            className="text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary"
          >
            {m.label}
            <span className="text-text-secondary normal-case tracking-normal ml-1.5">
              {m.value}
            </span>
          </span>
        ))}
      </div>

      <p className={`text-center mb-14 ${onMethodology ? "hidden" : ""}`}>
        <Link
          href="/methodology"
          className="text-[11px] font-mono text-text-secondary hover:text-accent transition-colors"
        >
          Read the full methodology &rarr;
        </Link>
      </p>

      <div className="flex flex-wrap items-center justify-between gap-y-5 gap-x-6 pt-5 border-t border-border/70">
        <p className="text-[11px] font-mono text-text-tertiary">
          {credit ? (
            <>
              Built and run by{" "}
              <a href={PERSON.url} className={FOOT_LINK} target="_blank" rel="noopener">
                Brad Shroyer
              </a>{" "}
              at{" "}
              <a href={vdUrl("/", "footer")} className={FOOT_LINK} target="_blank" rel="noopener">
                Veteran Design
              </a>
            </>
          ) : (
            <>
              Built by{" "}
              <a href={PERSON.url} className={FOOT_LINK} target="_blank" rel="noopener">
                Brad Shroyer
              </a>
            </>
          )}
          {" · "}
          <Link href="/about" className={FOOT_LINK}>
            About
          </Link>
          {" · "}
          <Link href="/neuralese" className={FOOT_LINK}>
            Neuralese
          </Link>
          {" · "}
          {weeklyNotes && (
            <>
              <Link href="/weekly" className={FOOT_LINK}>
                Weekly notes
              </Link>
              {" · "}
            </>
          )}
          <a
            href="https://github.com/bradshroyer/aisentimentindex"
            className={FOOT_LINK}
            target="_blank"
            rel="noopener noreferrer"
          >
            Source
          </a>
        </p>

        <div className="flex items-center gap-3">
          <span className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-secondary">
            Data source
          </span>
          <span className="text-[11px] font-mono text-text-secondary">
            RSS · {ACTIVE_SOURCE_COUNT} outlets ·{" "}
            <Link href="/methodology#collection-eras" className={FOOT_LINK}>
              earlier history backfilled
            </Link>
          </span>
        </div>
      </div>
    </footer>
  );
}
