"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { SCORER_NAME, vdUrl } from "@/lib/site";
import { shortDate } from "@/lib/format";
import { useSiteFlags } from "./SiteFlags";

interface MethodologyFooterProps {
  /**
   * The dataset's size and span. Pages built without the daily series (the
   * weekly notes, which read only local files) leave all four out, and the
   * footer drops the sentence that needs them.
   */
  totalHeadlines?: number;
  daysTracked?: number;
  firstDate?: string;
  lastDate?: string;
}

const FOOT_LINK = "text-text-secondary hover:text-accent transition-colors";

export function MethodologyFooter({
  totalHeadlines,
  daysTracked,
  firstDate,
  lastDate,
}: MethodologyFooterProps) {
  const onMethodology = usePathname() === "/methodology";
  const { weeklyNotes } = useSiteFlags();
  return (
    <footer className="pt-20 pb-12">
      <p className="mb-8 max-w-3xl text-sm text-text-secondary leading-relaxed">
        {SCORER_NAME}{" "}
        scores each headline for its stance toward AI, from &minus;1 to +1, several times a day.
        {totalHeadlines !== undefined && daysTracked !== undefined && firstDate && lastDate && (
          <>
            {" "}
            {totalHeadlines.toLocaleString("en-US")} headlines over {daysTracked.toLocaleString("en-US")} days,{" "}
            {shortDate(firstDate, firstDate.slice(0, 4) !== lastDate.slice(0, 4))} &ndash; {shortDate(lastDate, true)}.
          </>
        )}
        {!onMethodology && (
          <>
            {" "}
            <Link
              href="/methodology"
              className="text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2"
            >
              How it works
            </Link>
          </>
        )}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-y-5 gap-x-6 pt-5 border-t border-border/70">
        <p className="text-[11px] font-mono text-text-tertiary">
          Built and run by{" "}
          <a href={vdUrl("/", "footer")} className={FOOT_LINK} target="_blank" rel="noopener">
            Veteran Design
          </a>
          {" · "}
          <Link href="/about" className={FOOT_LINK}>
            About
          </Link>
          {" · "}
          <Link href="/neuralese" className={FOOT_LINK}>
            Neuralese
          </Link>
          {" · "}
          <Link href="/mcp-docs" className={FOOT_LINK}>
            Claude connector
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
          {" · "}
          <Link href="/privacy" className={FOOT_LINK}>
            Privacy
          </Link>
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
