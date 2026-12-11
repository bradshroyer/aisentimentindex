import Link from "next/link";
import type { DailyScore } from "@/lib/types";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { lastCompleteDay } from "@/lib/api";
import { addDays } from "@/lib/bucketing";
import { formatMagnitude, formatScore, longDate, monthLabel, shortDate, toneClass, weekday } from "@/lib/format";
import { MIN_HEADLINES_FOR_MONTH_SOURCE } from "@/lib/recaps";
import { periodStats } from "@/lib/stats";
import { publishedNotes } from "@/lib/weekly";
import { TRACKER } from "@/lib/neuralese";

// "This week" on the homepage: a server component handed to the client
// Dashboard as a slot, so it adds HTML (and crawlable links into the day
// archive) but no JavaScript. Every number is computed here from
// daily_scores through the last complete day; the sentence restates only
// numbers it shows.

const DAYS = 7;
const RECENT_LINKS = 10;
/** The latest weekly note is named here while its week ended this recently. */
const NOTE_FRESH_DAYS = 14;
const LINK = "text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2";

export function ThisWeek({ dailyScores, todayUtc }: { dailyScores: DailyScore[]; todayUtc: string }) {
  const last = lastCompleteDay(dailyScores, todayUtc);
  if (!last) return null;
  const through = last.date;
  const from = addDays(through, -(DAYS - 1));
  const week = periodStats(dailyScores, { from, to: through });
  const prior = periodStats(dailyScores, { from: addDays(from, -DAYS), to: addDays(from, -1) });
  if (week.headlineWeighted === null) return null;

  // Compare on the rounded values the reader sees, and only against a week
  // that is (nearly) complete.
  const round2 = (x: number) => Math.round(x * 100) / 100;
  const mean = week.headlineWeighted;
  const prev = prior.headlineWeighted !== null && prior.days >= DAYS - 1 ? prior.headlineWeighted : null;
  const named = week.outlets.filter((o) => o.count >= MIN_HEADLINES_FOR_MONTH_SOURCE);
  const top = named.length >= 2 ? named[0] : null;
  const bottom = named.length >= 2 ? named[named.length - 1] : null;
  const span = week.days === DAYS ? `the ${DAYS} days` : `the ${week.days} days with data in the week`;
  const outletCount =
    week.outlets.length === ACTIVE_SOURCE_COUNT ? `all ${ACTIVE_SOURCE_COUNT}` : `${week.outlets.length} of ${ACTIVE_SOURCE_COUNT}`;
  const recent = dailyScores.filter((d) => d.date <= through && d.count > 0).slice(-RECENT_LINKS).reverse();
  const year = through.slice(0, 4);
  const month = through.slice(0, 7);
  const notes = publishedNotes();
  const latestNote = notes[0] && notes[0].end >= addDays(through, -NOTE_FRESH_DAYS) ? notes[0] : null;

  let comparison = "";
  if (prev !== null) {
    const delta = round2(mean) - round2(prev);
    comparison =
      Math.abs(delta) < 0.02
        ? `, about level with the 7 days before (${formatScore(prev)})`
        : `, ${formatMagnitude(delta)} ${delta > 0 ? "higher" : "lower"} than the 7 days before (${formatScore(prev)})`;
  }

  return (
    <section aria-labelledby="this-week" className="animate-in delay-3 mt-6 rounded-xl border border-border bg-card card-glow px-5 py-5 sm:px-6">
      <p className="text-[10px] font-mono uppercase tracking-[0.28em] text-text-tertiary mb-2">
        All outlets &middot; {shortDate(from)} &ndash; {shortDate(through, true)}
      </p>
      <h2 id="this-week" className="font-serif text-2xl tracking-tight mb-3">
        The week to {shortDate(through)}
      </h2>
      <p className="text-sm text-text-secondary leading-relaxed">
        In {span} to {longDate(through)}, {week.count.toLocaleString("en-US")} AI headlines from {outletCount}{" "}
        outlets averaged{" "}
        <span className={toneClass(mean)}>{formatScore(mean)}</span>
        {comparison}.
        {top && bottom && (
          <>
            {" "}
            Among outlets with {MIN_HEADLINES_FOR_MONTH_SOURCE}+ headlines, {top.source} was the most positive (
            {formatScore(top.mean)}) and {bottom.source} the {bottom.mean > 0.05 ? "least positive" : "most critical"}{" "}
            ({formatScore(bottom.mean)}).
          </>
        )}
      </p>

      <ul role="list" className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-1.5" aria-label="Recent days">
        {recent.map((d) => (
          <li key={d.date}>
            <Link
              prefetch={false}
              href={`/day/${d.date}`}
              className="flex items-baseline justify-between gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs font-mono hover:border-accent transition-colors"
            >
              <span className="text-text-secondary">
                {weekday(d.date).slice(0, 3)} {shortDate(d.date)}
              </span>
              <span className={`tabular-nums ${toneClass(d.mean)}`}>{formatScore(d.mean)}</span>
            </Link>
          </li>
        ))}
      </ul>

      {latestNote && (
        <p className="mt-4 text-xs text-text-secondary leading-relaxed">
          Weekly note, {shortDate(latestNote.start)} &ndash; {shortDate(latestNote.end)}:{" "}
          <Link prefetch={false} href={`/weekly/${latestNote.week}`} className={LINK}>
            {latestNote.title}
          </Link>
        </p>
      )}

      <p className={`${latestNote ? "mt-2" : "mt-4"} text-xs text-text-secondary leading-relaxed`}>
        Explainer:{" "}
        <Link href="/neuralese" className={LINK}>
          What is neuralese?
        </Link>{" "}
        AI that reasons in numbers instead of words, and a weekly count of the{" "}
        {TRACKER.coverage.count.toLocaleString("en-US")} stories these outlets have run on whether people can
        still read AI reasoning.
      </p>

      <p className="mt-2 text-xs text-text-secondary leading-relaxed">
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
        {" · "}
        <Link href="/leaderboard" className={LINK}>
          Outlet rankings
        </Link>
      </p>
    </section>
  );
}
