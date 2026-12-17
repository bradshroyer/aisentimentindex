import "server-only";
import { createHash } from "crypto";
import { decodeEntities } from "./text";

// Weekly notes: the records scripts/weekly_post.py writes to data/weekly/
// (one JSON per ISO week). Every file in that folder is bundled at build
// time, so a new note needs a commit and a deploy but no code change, and no
// page that lists notes makes a database query for them.
//
// Server only: the records carry the whole frozen fact set and the editor's
// review notes, none of which belongs in a client bundle.

// ── The record, as far as the pages read it ──

export interface WeeklyHeadline {
  id: number;
  date: string;
  source: string;
  title: string;
  url: string;
  score: number;
  score_display: string;
}

export interface WeeklyDay {
  date: string;
  weekday: string;
  /** "Mon Sep 28" */
  label: string;
  count: number;
  low_volume: boolean;
  mean: number | null;
  mean_display: string | null;
  pos: number;
  neg: number;
  neu: number;
}

export interface WeeklyOutlet {
  source: string;
  count: number;
  mean: number;
  mean_display: string;
  prior_mean_display?: string;
  /** Computed from the two displayed values, so the row always adds up. */
  delta?: number;
  delta_display?: string;
}

export interface WeeklySection {
  heading: string;
  body: string;
  cites: number[];
}

export interface WeeklyPost {
  title: string;
  dek: string;
  direction: string;
  sections: WeeklySection[];
  picks: { id: number; why: string }[];
}

export interface WeeklyFacts {
  week: string;
  start: string;
  end: string;
  /** "Sep 28 – Oct 4, 2026" */
  label: string;
  data_through: string;
  index: { count: number; pos: number; neg: number; neu: number; mean: number; mean_display: string };
  prior_week: { week: string; count: number | null; mean_display: string | null };
  change: {
    direction: "up" | "down" | "flat";
    /** Absent for a week with no comparable prior week (2026-W18). */
    delta?: number;
    delta_display?: string;
    magnitude_display?: string;
  };
  days: WeeklyDay[];
  low_volume_threshold: number;
  outlets: WeeklyOutlet[];
  outlet_threshold: number;
  headlines: WeeklyHeadline[];
  headline_selection: string;
}

export interface WeeklyRecord {
  week: string;
  status: string;
  published?: boolean;
  /** YYYY-MM-DD, set by scripts/publish_weekly.py. */
  published_on?: string;
  retrospective?: boolean;
  written_on?: string;
  retrospective_note?: string;
  post: WeeklyPost | null;
  review?: { complete?: boolean; open?: unknown[]; text_sha?: string } | null;
  /** Only the fetch time is read; the rest is for the editor. */
  provenance?: { data_fetched_at?: string } | null;
  facts: WeeklyFacts;
}

/** A note the pages may show. The gate has checked `post` and the fetch time. */
export interface WeeklyNote {
  week: string;
  /** 40 for "2026-W40". */
  number: number;
  year: string;
  start: string;
  end: string;
  label: string;
  title: string;
  dek: string;
  /** False only in local preview (WEEKLY_PREVIEW=1): rendered noindex, with a banner. */
  published: boolean;
  publishedOn: string | null;
  /**
   * YYYY-MM-DD (UTC): the day the note's facts were fetched. Headlines that
   * arrived later are not in its figures, and the audit leaves them out too.
   */
  asOf: string;
  post: WeeklyPost;
  facts: WeeklyFacts;
  retrospectiveNote: string | null;
}

// ── Loading ──

type Context = { keys(): string[]; (id: string): unknown };

// Resolved by the bundler (webpack and Turbopack both implement
// require.context): the folder's JSON files become modules, so nothing reads
// the filesystem at request time and ISR pages need no file tracing.
const files = (require as unknown as { context(dir: string, deep: boolean, match: RegExp): Context }).context(
  "../data/weekly",
  false,
  /\.json$/
);

const WEEK_ID = /^\d{4}-W\d{2}$/;

function loadRecords(): WeeklyRecord[] {
  const out: WeeklyRecord[] = [];
  for (const key of files.keys()) {
    const name = key.replace(/^.*\//, "").replace(/\.json$/, "");
    if (!WEEK_ID.test(name)) continue;
    const mod = files(key) as { default?: WeeklyRecord } & WeeklyRecord;
    const record = mod.default ?? mod;
    // A file renamed by hand must not publish one week's note under another's URL.
    if (record?.week !== name || record.facts?.week !== name) continue;
    out.push(record);
  }
  return out;
}

// ── The gate ──

/**
 * Python's json.dumps(value, ensure_ascii=False, sort_keys=True), which is
 * what scripts/weekly_post.py hashes into review.text_sha. A post holds only
 * strings, integers, lists and objects, where JSON.stringify escapes exactly
 * as Python does.
 */
function pyJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pyJson).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}: ${pyJson(o[k])}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
}

/** The id of a note's exact text, as the review step recorded it. */
export function textSha(post: WeeklyPost): string {
  return createHash("sha256").update(pyJson(post), "utf8").digest("hex").slice(0, 16);
}

/** The UTC day a record's facts were fetched, or null if it doesn't say (record_as_of() in weekly_post.py). */
function asOfDay(r: WeeklyRecord): string | null {
  const at = r.provenance?.data_fetched_at;
  return typeof at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/.test(at) ? at.slice(0, 10) : null;
}

/**
 * Why a record may not be shown, whatever its `published` flag says: the
 * parts of `weekly_post.py --check` that need no database. Empty means the
 * text is the text the checks and the review passed.
 */
export function gateProblems(r: WeeklyRecord): string[] {
  const problems: string[] = [];
  if (r.status !== "DRAFT") problems.push(`status is ${r.status}`);
  if (!r.post) return [...problems, "no text"];
  if (!asOfDay(r)) problems.push("no record of when its facts were fetched");
  const rev = r.review;
  if (!rev) problems.push("not reviewed");
  else if (!rev.complete || (rev.open ?? []).length > 0) problems.push("the review did not pass");
  else if (rev.text_sha !== textSha(r.post)) problems.push("the text was edited after its review");
  return problems;
}

/**
 * Unpublished notes can be read locally with WEEKLY_PREVIEW=1 (they still
 * have to pass the gate). Never on the production deployment, whatever the
 * environment says.
 */
export function previewEnabled(): boolean {
  return process.env.WEEKLY_PREVIEW === "1" && process.env.VERCEL_ENV !== "production";
}

function toNote(r: WeeklyRecord): WeeklyNote {
  const post = r.post!;
  return {
    week: r.week,
    number: parseInt(r.week.slice(6), 10),
    year: r.week.slice(0, 4),
    start: r.facts.start,
    end: r.facts.end,
    label: r.facts.label,
    title: post.title,
    dek: post.dek,
    published: r.published === true,
    publishedOn: r.published === true ? r.published_on ?? null : null,
    asOf: asOfDay(r)!,
    post,
    facts: r.facts,
    retrospectiveNote: r.retrospective ? r.retrospective_note ?? null : null,
  };
}

let cache: WeeklyNote[] | null = null;

/** Every note that passes the gate, published or not, newest first. */
function gated(): WeeklyNote[] {
  if (cache) return cache;
  const notes: WeeklyNote[] = [];
  for (const r of loadRecords()) {
    const problems = gateProblems(r);
    if (problems.length > 0) {
      if (r.published === true) {
        console.warn(`weekly: ${r.week} is marked published but is not shown: ${problems.join("; ")}`);
      }
      continue;
    }
    notes.push(toNote(r));
  }
  notes.sort((a, b) => b.start.localeCompare(a.start));
  cache = notes;
  return notes;
}

/** Published notes, newest first: what the sitemap, feed and links list. */
export function publishedNotes(): WeeklyNote[] {
  return gated().filter((n) => n.published);
}

/** What /weekly renders: published notes, plus unpublished ones in local preview. */
export function visibleNotes(): WeeklyNote[] {
  return previewEnabled() ? gated() : publishedNotes();
}

export function getNote(week: string): WeeklyNote | null {
  return visibleNotes().find((n) => n.week === week) ?? null;
}

/** Published notes whose week has at least one day in the month (YYYY-MM). */
export function notesInMonth(month: string): WeeklyNote[] {
  return publishedNotes().filter((n) => n.start.slice(0, 7) === month || n.end.slice(0, 7) === month);
}

// ── Reading a note ──

/** "2026-W40" → "Week 40, 2026" */
export function weekName(note: Pick<WeeklyNote, "number" | "year">): string {
  return `Week ${note.number}, ${note.year}`;
}

/** The calendar months a week touches, in order (one or two). */
export function noteMonths(note: Pick<WeeklyNote, "start" | "end">): string[] {
  return [...new Set([note.start.slice(0, 7), note.end.slice(0, 7)])];
}

export interface CitedHeadline extends WeeklyHeadline {
  /** 1-based, in order of first citation. */
  n: number;
}

/**
 * The headlines a note cites, numbered in order of first appearance: the
 * same numbering scripts/weekly_post.py uses in the .md beside the record.
 */
export function citedHeadlines(note: Pick<WeeklyNote, "post" | "facts">): CitedHeadline[] {
  const byId = new Map(note.facts.headlines.map((h) => [h.id, h]));
  const out: CitedHeadline[] = [];
  const seen = new Set<number>();
  for (const s of note.post.sections) {
    for (const id of s.cites ?? []) {
      const h = byId.get(id);
      if (!h || seen.has(id)) continue;
      seen.add(id);
      out.push({ ...h, title: decodeEntities(h.title), n: out.length + 1 });
    }
  }
  return out;
}

/** The "worth reading" picks joined to their headlines. */
export function pickedHeadlines(note: Pick<WeeklyNote, "post" | "facts">): (WeeklyHeadline & { why: string })[] {
  const byId = new Map(note.facts.headlines.map((h) => [h.id, h]));
  return note.post.picks.flatMap((p) => {
    const h = byId.get(p.id);
    return h ? [{ ...h, title: decodeEntities(h.title), why: p.why }] : [];
  });
}

/** One line for lists and cards: "down 0.02 from +0.02" / "level with +0.09" / "". */
export function changePhrase(facts: WeeklyFacts): string {
  const { change, prior_week } = facts;
  if (change.delta_display === undefined || !prior_week.mean_display) return "";
  if (change.direction === "flat") return `level with ${prior_week.mean_display}`;
  return `${change.direction} ${change.magnitude_display} from ${prior_week.mean_display}`;
}
