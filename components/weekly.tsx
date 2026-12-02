import Link from "next/link";
import type { WeeklyFacts, WeeklyNote } from "@/lib/weekly";
import { toneClass } from "@/lib/format";

// Server-only presentational pieces for the weekly notes (/weekly, the note
// pages and the links into them from the monthly recaps). Like
// components/content.tsx: no hooks, no "use client", plain HTML.

/** "up 0.05" / "down 0.02" / "flat", or nothing for a week with no comparable prior week. */
function shortChange(facts: WeeklyFacts): string | null {
  const { change } = facts;
  if (change.delta_display === undefined) return null;
  return change.direction === "flat" ? "flat" : `${change.direction} ${change.magnitude_display}`;
}

/**
 * Notes as a list of links, in the order given. The full form (the index)
 * shows each note's dek; `compact` (monthly recaps) is one or two lines a note.
 */
export function WeeklyNoteList({ notes, compact = false }: { notes: WeeklyNote[]; compact?: boolean }) {
  return (
    <ul role="list" className="rounded-xl border border-border bg-card card-glow overflow-hidden">
      {notes.map((n) => {
        const change = shortChange(n.facts);
        return (
          <li key={n.week} className="border-b border-border last:border-b-0">
            <Link
              prefetch={false}
              href={`/weekly/${n.week}`}
              className={`group block px-4 sm:px-5 hover:bg-surface-alt/60 transition-colors ${compact ? "py-3" : "py-4"}`}
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-[11px] font-mono uppercase tracking-[0.18em] text-text-tertiary">
                  Week {n.number} &middot; {n.label}
                  {!n.published && <span className="text-accent"> &middot; not published</span>}
                </span>
                <span className="text-xs font-mono tabular-nums">
                  <span className={toneClass(n.facts.index.mean)}>{n.facts.index.mean_display}</span>
                  {change && <span className="text-text-tertiary"> {change}</span>}
                </span>
              </span>
              <span
                className={`block font-serif tracking-tight text-text-primary group-hover:text-accent transition-colors ${
                  compact ? "text-lg mt-0.5 leading-snug" : "text-xl sm:text-2xl mt-1.5 leading-tight"
                }`}
              >
                {n.title}
              </span>
              {!compact && (
                <span className="block text-sm text-text-secondary leading-relaxed mt-1.5">{n.dek}</span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Weekly readings as bars diverging from zero, oldest to newest. A picture
 * of the list beside it, so it carries no links of its own: with a year of
 * weeks each bar is a few pixels wide, too small to be a fair tap target.
 */
export function WeekBars({ notes }: { notes: WeeklyNote[] }) {
  const weeks = [...notes].sort((a, b) => a.start.localeCompare(b.start));
  if (weeks.length < 2) return null;
  const maxAbs = Math.max(0.1, ...weeks.map((w) => Math.abs(w.facts.index.mean))) * 1.1;
  let high = weeks[0];
  let low = weeks[0];
  for (const w of weeks) {
    if (w.facts.index.mean > high.facts.index.mean) high = w;
    if (w.facts.index.mean < low.facts.index.mean) low = w;
  }
  const first = weeks[0];
  const last = weeks[weeks.length - 1];
  const summary =
    `Weekly readings from week ${first.number} of ${first.year} to week ${last.number} of ${last.year}. ` +
    `Highest ${high.facts.index.mean_display} (${high.label}); lowest ${low.facts.index.mean_display} (${low.label}).`;

  return (
    <div className="rounded-xl border border-border bg-card card-glow px-3 pt-4 pb-3 sm:px-5">
      <div className="relative flex items-stretch gap-[2px] sm:gap-1 h-28" role="img" aria-label={summary}>
        <span className="absolute left-0 right-0 top-1/2 h-px bg-chart-zero" />
        {weeks.map((w) => {
          const mean = w.facts.index.mean;
          const pct = (Math.abs(mean) / maxAbs) * 50;
          return (
            <span
              key={w.week}
              title={`Week ${w.number} (${w.label}): ${w.facts.index.mean_display}`}
              className="relative flex-1 min-w-0"
            >
              <span
                className={`absolute inset-x-0 opacity-70 ${
                  mean >= 0 ? "bottom-1/2 bg-positive rounded-t-sm" : "top-1/2 bg-negative rounded-b-sm"
                }`}
                style={{ height: `${Math.max(pct, 1)}%` }}
              />
            </span>
          );
        })}
      </div>
      <div className="flex justify-between mt-2 text-[9px] font-mono text-text-tertiary" aria-hidden="true">
        <span>
          W{first.number} &middot; {first.label}
        </span>
        <span>
          W{last.number} &middot; {last.label}
        </span>
      </div>
    </div>
  );
}
