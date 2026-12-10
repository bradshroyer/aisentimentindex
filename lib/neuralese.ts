import "server-only";
import curatedData from "@/data/neuralese/curated.json";
import trackerData from "@/data/neuralese/tracker.json";
import { isValidDate, longDate } from "./format";

// The /neuralese page's data: two committed files in data/neuralese/.
//
//   curated.json   the explainer, the "what it is not" table, the dated
//                  snapshot, key dates, questions and the source list.
//                  Edited by hand; `reviewed` is the date of the last pass.
//   tracker.json   written by scripts/neuralese_tracker.py from the weekly
//                  export: term counts and the tracked stories.
//
// The page makes no database query and computes no figure of its own: every
// number it prints is read from one of these files (or is a fixed fact about
// the 2026-12-10 review, in REVIEW below). This module only types the files,
// checks that they fit together, numbers the citations, builds the generated
// sentences and makes one yes/no test on the stories' scores
// (meanGapIsNoise), so the TSX stays declarative.
//
// Server only: the files carry every story's rationale and the whole source
// list, none of which belongs in a client bundle. Anything that imports this
// module (the page, the sitemap, llms.txt) fails the build when a check in
// validate() does not hold.

// ── curated.json ──

export interface NeuraleseSource {
  id: string;
  label: string;
  publisher: string;
  /** Publication date, or the read date for an undated page (the label says so). */
  date: string;
  url: string;
  /** primary: the cited page is where the claim was published. secondary: read only through `via`. */
  verification: "primary" | "secondary";
  via?: string;
  /** The day the source was opened. */
  checked: string;
}

/** A source with its number on the page (order of first citation). */
export interface NumberedSource extends NeuraleseSource {
  n: number;
}

export interface CitedText {
  text: string;
  sources: string[];
}

export interface ExplainerSection {
  id: string;
  heading: string;
  paragraphs: CitedText[];
}

export interface NotThisRow {
  term: string;
  what: string;
  difference: string;
  sources: string[];
}

export interface KeyDate {
  date: string;
  label: string;
  source: string;
  /** Headline ids in the index; only those among the tracked stories can be linked. */
  covered_by: number[];
}

export interface ElsewhereLink {
  label: string;
  url: string;
  note: string;
}

export interface NeuraleseQuestion {
  q: string;
  a: string;
  sources: string[];
}

export interface Curated {
  version: number;
  reviewed: string;
  /** The day this text was first written; fixed. `reviewed` is the date that moves. */
  first_drafted: string;
  note: string;
  definition: string;
  sources: NeuraleseSource[];
  explainer: ExplainerSection[];
  not_this: NotThisRow[];
  snapshot: CitedText[];
  key_dates: KeyDate[];
  elsewhere: ElsewhereLink[];
  questions: NeuraleseQuestion[];
}

// ── tracker.json ──

export interface TermRow {
  key: string;
  label: string;
  pattern: string;
  /** On-topic headlines whose title or summary matches. */
  matches: number;
  in_title: number;
  first: string | null;
  latest: string | null;
  story_ids: number[];
}

export interface QuarterRow {
  /** "2026-Q3" */
  quarter: string;
  count: number;
  /** On-topic headlines in the quarter. */
  universe: number;
  per_1000: number;
  backfill: number;
  rss: number;
  partial: boolean;
}

export interface BranchCount {
  branch: string;
  label: string;
  count: number;
}

export interface OutletCount {
  source: string;
  count: number;
}

export interface TrackedStory {
  id: number;
  date: string;
  source: string;
  title: string;
  url: string;
  score: number;
  rationale: string | null;
  collection: "backfill" | "rss";
  branch: string;
  /** Listed but left out of every count. */
  roundup: boolean;
  /** Keys of the TermRows the title or summary matches. */
  uses_term: string[];
  labelled_by: string;
}

export interface Tracker {
  version: number;
  generated_at: string;
  definition_version: number;
  first_date: string;
  /** The last complete day the counts include. */
  through: string;
  /** Every on-topic headline over the same period. */
  universe: { headlines: number; mean: number };
  terms: TermRow[];
  coverage: {
    count: number;
    roundups: number;
    /** Candidates not yet judged. */
    pending: number;
    reviewed_through: string;
    candidates: number;
    /** Simple (unweighted) mean of the counted stories; null when there are none. */
    mean: number | null;
    pos: number;
    neu: number;
    neg: number;
    by_branch: BranchCount[];
    by_quarter: QuarterRow[];
    by_source: OutletCount[];
    /** Counted stories and round-ups, newest first. */
    stories: TrackedStory[];
  };
}

export const CURATED = curatedData as unknown as Curated;
export const TRACKER = trackerData as unknown as Tracker;

// ── Constants ──

/** The tracked stories' mean is shown only from this many stories up. */
export const MIN_STORIES_FOR_MEAN = 30;

/** The page says so when `through` is more than this many days old (the refresh is weekly). */
export const STALE_AFTER_DAYS = 21;

/** The key of the term row for the word itself. */
export const WORD = "neuralese";

/**
 * The model that judges new candidates each week. Mirrors JUDGE_MODEL in
 * scripts/neuralese_tracker.py: change both together.
 */
export const JUDGE_MODEL_ID = "claude-opus-5-5";

/**
 * The review that labelled history, from the `note` in
 * data/neuralese/labels.json. Facts about a past event: they do not move when
 * later runs add candidates, so they are fixed here and not read from
 * tracker.json (whose `candidates` keeps growing).
 */
export const REVIEW = {
  on: "2026-12-10",
  /** Candidate headlines the first pass read. */
  candidates: 2242,
  /** Rows the first pass shortlisted; three independent passes then voted on each. */
  shortlisted: 113,
  /**
   * `neuralese_tracker.py --eval`, run 2026-12-10: the weekly judge re-judged
   * every review match and as many review rejections. Fixed facts; rerun and
   * update after changing the definition, the model or its effort.
   */
  eval: { on: "2026-12-10", compared: 92, agreed: 89, matches: 46, matchesFound: 44, rejections: 46, rejectionsKept: 45 },
} as const;

/**
 * What counts as coverage of "reasoning transparency", as the page prints it.
 * A plain-language copy of DEFINITION in scripts/neuralese_tracker.py, which
 * is what the weekly judgment is made against. The two must describe the same
 * rule: validate() fails the build when the script's version (carried in
 * tracker.json) is not DEFINITION_VERSION, or when the branches differ. After
 * changing the script's definition, rewrite this text and bump the number.
 */
export const DEFINITION_VERSION = 1;

export const DEFINITION = {
  lead:
    "A headline counts when its subject, in the headline or the outlet's summary, is how readable AI models' reasoning or communication is to people. It has to fall under one of three branches.",
  branches: [
    {
      branch: "a",
      label: "Reasoning visibility",
      text: "Whether a model's step-by-step reasoning (its chain of thought) is written out, shown, hidden, summarized, faithful to what the model actually did, or monitored.",
    },
    {
      branch: "b",
      label: "Reading the internals",
      text: "Research or tools that read or explain what happens inside a model (interpretability), a model's reports about its own internal states (introspection), or techniques built to make a model report what it actually did and why.",
    },
    {
      branch: "c",
      label: "Unreadable reasoning or communication",
      text: "Models reasoning in internal vectors or looped layers instead of written steps (latent reasoning, neuralese, recurrent depth), or models communicating with each other in codes, dialects or signals that people cannot read or are not meant to read.",
    },
  ],
  out:
    "Left out: stories about model misbehavior (deception, scheming, sabotage, rogue agents) that do not turn on reading the model's reasoning or internals; product launches that only mention a reasoning or thinking mode; general AI-safety policy, regulation or company codes of conduct, unless the headline or summary itself makes reasoning transparency the subject; transparency about training data, companies or the labeling of AI-generated content; decoding human brains or thoughts; and stories where AI is incidental.",
  roundups:
    "A newsletter round-up that repeats a story already on the list (MIT Technology Review's \"The Download\", for example) is shown in the list and left out of every count.",
} as const;

// ── Checks, at module load ──

/** Element ids the page uses itself; an explainer section may not reuse one. */
const RESERVED_IDS = new Set([
  "content",
  "explainer",
  "not",
  "snapshot",
  "key-dates",
  "elsewhere",
  "word",
  "coverage",
  "definition",
  "quarters",
  "outlets",
  "stories",
  "tone",
  "questions",
  "method",
  "limits",
  "sources",
  "cite",
]);

function fail(message: string): never {
  throw new Error(`data/neuralese: ${message}`);
}

function validate(curated: Curated, tracker: Tracker): void {
  if (!isValidDate(curated.reviewed)) fail(`curated.json "reviewed" is not a date: ${curated.reviewed}`);
  if (!isValidDate(curated.first_drafted) || curated.first_drafted > curated.reviewed) {
    fail(`curated.json "first_drafted" is not a date on or before "reviewed": ${curated.first_drafted}`);
  }
  for (const key of ["first_date", "through"] as const) {
    if (!isValidDate(tracker[key])) fail(`tracker.json "${key}" is not a date: ${tracker[key]}`);
  }

  const ids = new Set<string>();
  for (const s of curated.sources) {
    if (ids.has(s.id)) fail(`curated.json lists the source "${s.id}" twice`);
    ids.add(s.id);
    if (!/^https?:\/\//.test(s.url)) fail(`source "${s.id}" has no http(s) url`);
    if (!isValidDate(s.date) || !isValidDate(s.checked)) fail(`source "${s.id}" has a bad date or checked date`);
    if (s.verification !== "primary" && s.verification !== "secondary") {
      fail(`source "${s.id}" has verification "${s.verification}" (expected primary or secondary)`);
    }
    if (s.verification === "secondary" && !s.via) fail(`secondary source "${s.id}" has no "via"`);
  }
  const cited = (where: string, list: string[]) => {
    for (const id of list) {
      if (!ids.has(id)) fail(`${where} cites the source "${id}", which is not in curated.json "sources"`);
    }
  };
  const sectionIds = new Set<string>();
  for (const s of curated.explainer) {
    if (!/^[a-z][a-z0-9-]*$/.test(s.id)) fail(`explainer section id "${s.id}" is not a lowercase slug`);
    if (sectionIds.has(s.id) || RESERVED_IDS.has(s.id) || s.id.startsWith("src-")) {
      fail(`explainer section id "${s.id}" is already used on the page`);
    }
    sectionIds.add(s.id);
    s.paragraphs.forEach((p, i) => cited(`explainer "${s.id}" paragraph ${i + 1}`, p.sources));
  }
  curated.not_this.forEach((r) => cited(`not_this "${r.term}"`, r.sources));
  curated.snapshot.forEach((b, i) => cited(`snapshot bullet ${i + 1}`, b.sources));
  curated.key_dates.forEach((k) => {
    if (!isValidDate(k.date)) fail(`key date "${k.label}" has a bad date`);
    cited(`key date ${k.date}`, [k.source]);
  });
  curated.questions.forEach((q) => cited(`question "${q.q}"`, q.sources));

  if (tracker.definition_version !== DEFINITION_VERSION) {
    fail(
      `tracker.json was built with definition version ${tracker.definition_version}, but lib/neuralese.ts prints version ${DEFINITION_VERSION}. Rewrite DEFINITION there to match scripts/neuralese_tracker.py and bump DEFINITION_VERSION.`
    );
  }
  const printed = DEFINITION.branches.map((b) => `${b.branch}:${b.label}`).join("|");
  const counted = tracker.coverage.by_branch.map((b) => `${b.branch}:${b.label}`).join("|");
  if (printed !== counted) {
    fail(`the branches in tracker.json (${counted}) are not the ones lib/neuralese.ts prints (${printed})`);
  }
  if (!tracker.terms.some((t) => t.key === WORD)) fail(`tracker.json has no "${WORD}" term row`);
  for (const s of tracker.coverage.stories) {
    if (!isValidDate(s.date)) fail(`story ${s.id} has a bad date`);
  }
}

validate(CURATED, TRACKER);

// ── Citations ──

/** Every place the page cites sources, in the order it renders them. */
function citationsInPageOrder(curated: Curated): string[] {
  return [
    ...curated.explainer.flatMap((s) => s.paragraphs.flatMap((p) => p.sources)),
    ...curated.not_this.flatMap((r) => r.sources),
    ...curated.snapshot.flatMap((b) => b.sources),
    ...curated.key_dates.map((k) => k.source),
    ...curated.questions.flatMap((q) => q.sources),
  ];
}

function numberSources(curated: Curated): NumberedSource[] {
  const byId = new Map(curated.sources.map((s) => [s.id, s]));
  const order: string[] = [];
  const seen = new Set<string>();
  // Cited sources first, by first citation; then any the text never cites, in file order.
  for (const id of [...citationsInPageOrder(curated), ...curated.sources.map((s) => s.id)]) {
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
  }
  return order.map((id, i) => ({ ...byId.get(id)!, n: i + 1 }));
}

/** The source list as the page prints it: numbered in order of first citation. */
export const NUMBERED_SOURCES: NumberedSource[] = numberSources(CURATED);

const SOURCE_BY_ID = new Map(NUMBERED_SOURCES.map((s) => [s.id, s]));

/** The numbered sources behind a list of ids: each once, lowest number first. */
export function citations(ids: readonly string[]): NumberedSource[] {
  const out = new Map<number, NumberedSource>();
  for (const id of ids) {
    const s = SOURCE_BY_ID.get(id);
    if (s) out.set(s.n, s);
  }
  return [...out.values()].sort((a, b) => a.n - b.n);
}

/** "primary source" or "via TechCrunch", the label on a key date's source link. */
export function verificationLabel(s: NeuraleseSource): string {
  return s.verification === "secondary" && s.via ? `via ${s.via}` : "primary source";
}

// ── Dates ──

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** True when the coverage data ends more than STALE_AFTER_DAYS before `todayIso`. */
export function isStale(through: string, todayIso: string): boolean {
  return dayNumber(todayIso) - dayNumber(through) > STALE_AFTER_DAYS;
}

/** The later of the explainer's review date and the coverage's last day. */
export function lastModified(curated: Curated = CURATED, tracker: Tracker = TRACKER): string {
  return curated.reviewed > tracker.through ? curated.reviewed : tracker.through;
}

/** "2026-Q4" → "Q4 2026" */
export function quarterLabel(quarter: string): string {
  const [year, q] = quarter.split("-");
  return `${q} ${year}`;
}

// ── Stories ──

const STORY_BY_ID = new Map(TRACKER.coverage.stories.map((s) => [s.id, s]));

/** The tracked stories behind a list of headline ids; ids that are not tracked are dropped. */
export function trackedStories(ids: readonly number[], tracker: Tracker = TRACKER): TrackedStory[] {
  const byId = tracker === TRACKER ? STORY_BY_ID : new Map(tracker.coverage.stories.map((s) => [s.id, s]));
  return ids.flatMap((id) => {
    const s = byId.get(id);
    return s ? [s] : [];
  });
}

export function usesTheWord(story: TrackedStory): boolean {
  return story.uses_term.includes(WORD);
}

/**
 * The day pages that carry a key date's coverage: one entry per day, oldest
 * first, with the outlets tracked that day. Built only from `covered_by` ids
 * that are tracked stories, since the page knows no other headline's date.
 */
export function coveredDays(k: KeyDate, tracker: Tracker = TRACKER): { date: string; outlets: string[] }[] {
  const days = new Map<string, string[]>();
  for (const s of trackedStories(k.covered_by, tracker)) {
    const outlets = days.get(s.date) ?? [];
    if (!outlets.includes(s.source)) outlets.push(s.source);
    days.set(s.date, outlets);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, outlets]) => ({ date, outlets }));
}

// ── The word ──

export function wordTerm(tracker: Tracker = TRACKER): TermRow {
  return tracker.terms.find((t) => t.key === WORD)!;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * One sentence on the word's appearances in tracked headlines, built only
 * from the term row (and, for the outlet count, the tracked stories it lists:
 * the count is given only when every listed id is among them).
 */
export function wordSentence(tracker: Tracker = TRACKER): string {
  const t = wordTerm(tracker);
  const through = longDate(tracker.through);
  const outlets = tracker.coverage.by_source.length;
  if (t.matches === 0 || !t.first || !t.latest) {
    return `Through ${through}, the word had not appeared in any headline or summary the index collected from the ${outlets} tracked outlets.`;
  }
  const stories = trackedStories(t.story_ids, tracker);
  const from = stories.length === t.story_ids.length ? new Set(stories.map((s) => s.source)).size : null;
  const whose = from === null ? `from the ${outlets} tracked outlets` : `from ${from} of the ${outlets} tracked outlets`;
  const where =
    t.in_title === 0
      ? "never in the headline itself"
      : t.in_title === t.matches
        ? plural(t.matches, "in the headline itself", "each time in the headline itself")
        : `${t.in_title.toLocaleString("en-US")} of them in the headline itself`;
  const when =
    t.first !== t.latest
      ? `first on ${longDate(t.first)} and most recently on ${longDate(t.latest)}`
      : `${plural(t.matches, "on", "all on")} ${longDate(t.first)}`;
  return (
    `Through ${through}, the word had appeared in the headline or summary of ${t.matches.toLocaleString("en-US")} ` +
    `${plural(t.matches, "story", "stories")} the index collected ${whose} (${where}), ${when}.`
  );
}

// ── How it reads ──

/** True when there are enough tracked stories to print their mean. */
export function showsMean(tracker: Tracker = TRACKER): boolean {
  return tracker.coverage.count >= MIN_STORIES_FOR_MEAN && tracker.coverage.mean !== null;
}

/**
 * True when the tracked stories' mean is within two standard errors of the
 * all-headline mean, so the page says the gap shows nothing. A yes/no the
 * page prints a sentence on, not a figure: the weekly refresh can change the
 * answer, so the sentence follows the data instead of being fixed text.
 */
export function meanGapIsNoise(tracker: Tracker = TRACKER): boolean {
  const scores = tracker.coverage.stories.filter((s) => !s.roundup).map((s) => s.score);
  if (scores.length < 2) return true;
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const variance = scores.reduce((a, b) => a + (b - avg) ** 2, 0) / (scores.length - 1);
  return Math.abs(avg - tracker.universe.mean) < 2 * Math.sqrt(variance / scores.length);
}
