import Link from "next/link";
import type { DailyScore, Headline } from "@/lib/types";
import { addDays } from "@/lib/bucketing";
import { formatScore, joinList, shortDate, toneClass, weekday } from "@/lib/format";
import { weekLead } from "@/lib/home";
import { EQUAL_WEIGHT_MIN_HEADLINES, periodStats } from "@/lib/stats";

// The homepage's opening, server-rendered: what the coverage said this week in
// words, the last full day's strongest story each way with the scorer's reason,
// and every outlet on one critical-to-positive scale. Everything is computed
// through the last complete day.

/** Long enough for quiet outlets, short enough to sit wholly in live RSS collection. */
const OUTLET_DAYS = 90;
/** Half-width of the outlet scale; it widens if an outlet ever passes it. */
const OUTLET_SCALE = 0.4;
/** Outlets this close in score share the heading. */
const TIE = 0.02;
const LINK = "text-text-primary hover:text-accent transition-colors underline decoration-border underline-offset-2";

export interface LeadStory {
  headline: Headline;
  /** Another story that day has the same score. */
  tied: boolean;
}

function Story({ label, story }: { label: string; story: Headline }) {
  return (
    <div className="border-t border-border pt-4">
      <h3 className="text-sm text-text-secondary">{label}</h3>
      <p className="mt-1.5 text-lg sm:text-xl leading-snug text-text-primary">
        {story.url ? (
          <a href={story.url} target="_blank" rel="noopener noreferrer" className="hover:text-accent transition-colors">
            {story.title}
          </a>
        ) : (
          story.title
        )}
      </p>
      <p className="mt-2 text-sm text-text-secondary leading-relaxed">
        {story.source} <span aria-hidden="true">&middot;</span>{" "}
        <span className={`tabular-nums ${toneClass(story.score)}`}>{formatScore(story.score)}</span>
        {story.rationale && <> {" "}&mdash; {story.rationale}</>}
      </p>
    </div>
  );
}

function OutletScale({ dailyScores, through }: { dailyScores: DailyScore[]; through: string }) {
  const from = addDays(through, -(OUTLET_DAYS - 1));
  const rows = periodStats(dailyScores, { from, to: through }).outlets.filter(
    (o) => o.count >= EQUAL_WEIGHT_MIN_HEADLINES
  );
  if (rows.length < 2) return null;
  // Outlets within a hair of the end are named together rather than ranked.
  const top = rows.filter((o) => rows[0].mean - o.mean <= TIE);
  const bottom = rows.filter((o) => o.mean - rows[rows.length - 1].mean <= TIE).reverse();
  const scale = Math.max(OUTLET_SCALE, ...rows.map((o) => Math.ceil(Math.abs(o.mean) * 10) / 10));
  const at = (mean: number) => 50 + (mean / scale) * 50;

  return (
    <section aria-labelledby="outlets">
      <h2 id="outlets" className="font-serif text-2xl tracking-tight leading-snug">
        {joinList(bottom.map((o) => o.source))} {bottom.length > 1 ? "are" : "is"} the{" "}
        {bottom[0].mean > 0.05 ? "least positive about" : "most critical of"} AI, {joinList(top.map((o) => o.source))}{" "}
        the {top[0].mean < -0.05 ? "least critical" : "most positive"}
      </h2>
      <div className="mt-4 flex justify-between pl-[8.25rem] pr-[3.25rem] text-xs text-text-tertiary" aria-hidden="true">
        <span>more critical</span>
        <span>more positive</span>
      </div>
      <ol role="list" className="mt-1">
        {rows.map((o) => (
          <li key={o.source} className="grid grid-cols-[7.5rem_1fr_2.5rem] items-center gap-3 h-7 text-sm">
            <span className="truncate text-text-primary">{o.source}</span>
            <span className="relative h-full" aria-hidden="true">
              <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
              <span className="absolute left-1/2 inset-y-0 w-px bg-text-tertiary/40" />
              <span
                className={`absolute top-1/2 h-0.5 -translate-y-1/2 ${o.mean < 0 ? "bg-negative" : "bg-positive"}`}
                style={{ left: `${Math.min(50, at(o.mean))}%`, width: `${Math.abs(at(o.mean) - 50)}%` }}
              />
              <span
                className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                  o.mean < 0 ? "bg-negative" : "bg-positive"
                }`}
                style={{ left: `${at(o.mean)}%` }}
              />
            </span>
            <span className={`text-right tabular-nums ${toneClass(o.mean)}`}>{formatScore(o.mean)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm text-text-secondary leading-relaxed">
        Average score of each outlet&rsquo;s AI headlines, {shortDate(from)} &ndash; {shortDate(through, true)}. It
        reflects which stories an outlet picks as well as how it frames them.{" "}
        <Link href="/leaderboard" className={LINK}>
          Full ranking
        </Link>
      </p>
    </section>
  );
}

export function HomeLead({
  dailyScores,
  through,
  positive,
  negative,
}: {
  dailyScores: DailyScore[];
  /** The last complete day. */
  through: string;
  /** That day's strongest story each way, with `rationale`; null when none qualifies. */
  positive: LeadStory | null;
  negative: LeadStory | null;
}) {
  const lead = weekLead(dailyScores, through);
  if (!lead) return null;
  const day = `${weekday(through)}, ${shortDate(through)}`;

  return (
    <div className="mb-14">
      <section aria-labelledby="lead" className="max-w-4xl">
        <h2 id="lead" className="font-serif text-4xl sm:text-5xl tracking-tight leading-[1.1]">
          {lead.claim}: <span className="text-positive">{lead.positive}% of headlines positive</span>,{" "}
          <span className="text-negative">{lead.critical}% critical</span>
        </h2>
        <p className="mt-4 text-base text-text-secondary leading-relaxed">
          {lead.count.toLocaleString("en-US")} headlines in the week to {shortDate(through, true)}.{" "}
          {lead.change && <>{lead.change} </>}
          The average headline scored{" "}
          <span className="text-text-primary tabular-nums">{formatScore(lead.mean)}</span>, where
          &minus;1 is critical of AI and +1 is positive about it.
        </p>
      </section>

      <div className="mt-12 grid gap-x-16 gap-y-12 lg:grid-cols-2">
        {(positive || negative) && (
          <section aria-labelledby="stories">
            <h2 id="stories" className="font-serif text-2xl tracking-tight leading-snug mb-4">
              The strongest stories on {day}
            </h2>
            <div className="space-y-6">
              {positive && (
                <Story label={positive.tied ? "Among the most positive" : "Most positive"} story={positive.headline} />
              )}
              {negative && (
                <Story label={negative.tied ? "Among the most critical" : "Most critical"} story={negative.headline} />
              )}
            </div>
            <p className="mt-5 text-sm text-text-secondary">
              <Link prefetch={false} href={`/day/${through}`} className={LINK}>
                Every headline from that day, with reasons
              </Link>
            </p>
          </section>
        )}
        <OutletScale dailyScores={dailyScores} through={through} />
      </div>
    </div>
  );
}
