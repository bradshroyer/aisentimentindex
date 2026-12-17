import Link from "next/link";
import type { DailyScore } from "@/lib/types";
import { addDays } from "@/lib/bucketing";
import { formatScore, monthLabel, shortDate, toneClass, weekday } from "@/lib/format";
import { publishedNotes } from "@/lib/weekly";
import { TRACKER } from "@/lib/neuralese";

// Links into the archive, below the homepage chart. A server component handed
// to the client Dashboard as a slot, so it adds crawlable HTML but no JavaScript.

const RECENT_LINKS = 10;
/** The latest weekly note is named here while its week ended this recently. */
const NOTE_FRESH_DAYS = 14;
const LINK = "text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2";

export function RecentDays({ dailyScores, through }: { dailyScores: DailyScore[]; through: string }) {
  const recent = dailyScores.filter((d) => d.date <= through && d.count > 0).slice(-RECENT_LINKS).reverse();
  const year = through.slice(0, 4);
  const month = through.slice(0, 7);
  const notes = publishedNotes();
  const latestNote = notes[0] && notes[0].end >= addDays(through, -NOTE_FRESH_DAYS) ? notes[0] : null;

  return (
    <section aria-labelledby="recent-days" className="py-8">
      <h2 id="recent-days" className="font-serif text-2xl tracking-tight mb-4">
        Recent days, all outlets
      </h2>
      <ul role="list" className="grid grid-cols-2 sm:grid-cols-5 gap-x-6">
        {recent.map((d) => (
          <li key={d.date}>
            <Link
              prefetch={false}
              href={`/day/${d.date}`}
              className="flex items-baseline justify-between gap-2 border-t border-border py-2 text-sm hover:text-accent transition-colors"
            >
              <span>
                {weekday(d.date).slice(0, 3)} {shortDate(d.date)}
              </span>
              <span className={`tabular-nums ${toneClass(d.mean)}`}>{formatScore(d.mean)}</span>
            </Link>
          </li>
        ))}
      </ul>

      <div className="mt-5 space-y-2 text-sm text-text-secondary leading-relaxed">
        {latestNote && (
          <p>
            Weekly note, {shortDate(latestNote.start)} &ndash; {shortDate(latestNote.end)}:{" "}
            <Link prefetch={false} href={`/weekly/${latestNote.week}`} className={LINK}>
              {latestNote.title}
            </Link>
          </p>
        )}
        <p>
          Explainer:{" "}
          <Link href="/neuralese" className={LINK}>
            What is neuralese?
          </Link>{" "}
          AI that reasons in numbers instead of words, and a weekly count of the{" "}
          {TRACKER.coverage.count.toLocaleString("en-US")} stories these outlets have run on whether people can still
          read AI reasoning.
        </p>
        <p>
          More:{" "}
          <Link prefetch={false} href={`/monthly/${month}`} className={LINK}>
            {monthLabel(month)}
          </Link>
          {" · "}
          <Link prefetch={false} href={`/year/${year}`} className={LINK}>
            {year} in review
          </Link>
          {" · "}
          {notes.length > 0 && (
            <>
              <Link href="/weekly" className={LINK}>
                Weekly notes
              </Link>
              {" · "}
            </>
          )}
          <Link href="/findings" className={LINK}>
            Findings
          </Link>
        </p>
      </div>
    </section>
  );
}
