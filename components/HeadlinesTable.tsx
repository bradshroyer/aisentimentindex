"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import type { Headline } from "@/lib/types";
import { formatScore } from "@/lib/format";

/** The list opens short on the homepage and grows by a longer page each time. */
const FIRST_PAGE = 10;
const PAGE_SIZE = 25;

interface HeadlinesTableProps {
  headlines: Headline[];
  selectedDate: string | null;
  selectedLabel?: string | null;
  onClearDate: () => void;
  /** True while older headlines are being fetched for a widened view. */
  loading?: boolean;
}

function scoreColor(score: number): string {
  if (score > 0.05) return "text-positive";
  if (score < -0.05) return "text-negative";
  return "text-neutral";
}

function formatShortDate(dateStr: string): string {
  const [, month, day] = dateStr.split("-");
  const months = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[parseInt(month, 10)]} ${parseInt(day, 10)}`;
}

export function HeadlinesTable({
  headlines,
  selectedDate,
  selectedLabel,
  onClearDate,
  loading = false,
}: HeadlinesTableProps) {
  const [page, setPage] = useState(0);

  // Reset page when headlines change
  const headlineKey = `${headlines.length}-${selectedDate}`;
  const [prevKey, setPrevKey] = useState(headlineKey);
  if (headlineKey !== prevKey) {
    setPage(0);
    setPrevKey(headlineKey);
  }

  const visible = useMemo(
    () => headlines.slice(0, FIRST_PAGE + page * PAGE_SIZE),
    [headlines, page]
  );

  const hasMore = visible.length < headlines.length;

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xl font-serif">
          {selectedDate ? (
            <>
              Headlines for{" "}
              <span className="text-accent">{selectedLabel ?? selectedDate}</span>
              {!(loading && headlines.length === 0) && (
                <span className="text-sm font-normal text-text-secondary ml-2">
                  ({headlines.length.toLocaleString("en-US")} headline{headlines.length !== 1 ? "s" : ""})
                </span>
              )}
            </>
          ) : (
            "Latest headlines"
          )}
        </h2>
        {selectedDate && (
          <button
            onClick={onClearDate}
            className="text-sm text-text-tertiary hover:text-text-primary cursor-pointer"
          >
            Clear filter
          </button>
        )}
      </div>

      <div className="bg-card border border-border rounded-lg overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="bg-surface-alt border-b border-border">
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wider font-mono">
                  Headline
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wider w-36 hidden sm:table-cell font-mono">
                  Source
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wider w-24 hidden sm:table-cell font-mono">
                  Date
                </th>
                <th className="text-right px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wider w-20 font-mono">
                  Score
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((h) => (
                <tr
                  key={h.id}
                  className="border-b border-border/50 last:border-b-0 hover:bg-surface-alt/50 transition-colors"
                >
                  <td className="px-4 py-3 text-sm">
                    {h.url ? (
                      <a
                        href={h.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-text-primary hover:text-accent hover:underline"
                      >
                        {h.title}
                      </a>
                    ) : (
                      h.title
                    )}
                    {/* Show source inline on mobile */}
                    <span className="block sm:hidden text-xs text-text-tertiary mt-0.5">
                      {h.source} &middot;{" "}
                      <Link href={`/day/${h.date}`} prefetch={false} className="hover:text-accent transition-colors">
                        {formatShortDate(h.date)}
                      </Link>
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-text-secondary hidden sm:table-cell">
                    {h.source}
                  </td>
                  <td className="px-4 py-3 text-sm text-text-tertiary font-mono tabular-nums hidden sm:table-cell whitespace-nowrap">
                    <Link
                      href={`/day/${h.date}`}
                      prefetch={false}
                      className="hover:text-accent transition-colors"
                      title="See every headline from this day"
                    >
                      {formatShortDate(h.date)}
                    </Link>
                  </td>
                  <td
                    className={`px-4 py-3 text-sm text-right font-mono tabular-nums ${scoreColor(h.score)}`}
                  >
                    {formatScore(h.score)}
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-8 text-center text-sm text-text-tertiary"
                  >
                    {loading ? "Loading headlines…" : "No headlines found for this filter."}
                  </td>
                </tr>
              )}
          </tbody>
        </table>
      </div>

      {hasMore && (
        <button
          onClick={() => setPage((p) => p + 1)}
          type="button"
          className="block mx-auto mt-4 px-6 py-2 bg-accent text-on-accent rounded-lg
                     text-sm font-medium hover:bg-accent-hover transition-colors cursor-pointer"
        >
          Show more
          <span className="ml-1.5 font-normal">
            ({(headlines.length - visible.length).toLocaleString()} remaining)
          </span>
        </button>
      )}
    </div>
  );
}
