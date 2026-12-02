import type { Headline } from "./types";
import taxonomy from "@/data/topics.json";

// Topic and company breakdowns for the monthly recap pages, built from the
// model tags `scripts/tag_topics.py` writes (migration 009). data/topics.json
// is the single source for the slugs, labels and canonical company names, the
// same file the tagging prompt is built from.
//
// A headline carries one or two topics (main first) and is counted under each,
// so topic counts add up to more than the tagged total and shares to more than
// 100%. Rows with `topics` NULL (not tagged yet — ingest does not tag) are left
// out of every figure here and reported as `untagged` so the page can say so.

export interface TopicDef {
  slug: string;
  label: string;
}

export const TOPICS: TopicDef[] = taxonomy.topics.map((t) => ({ slug: t.slug, label: t.label }));

/**
 * A topic's or company's mean needs this many headlines before the page shows
 * it — the same bar the month's outlet callouts use (MIN_HEADLINES_FOR_MONTH_SOURCE
 * in lib/recaps.ts). Below it the row keeps its count but not a score.
 */
export const MIN_HEADLINES_FOR_TOPIC_MEAN = 10;

/** How many companies the "most-covered companies" list shows, at most. */
export const TOP_COMPANIES = 8;
/** A company named in fewer headlines than this isn't "most-covered" at all. */
export const MIN_HEADLINES_FOR_COMPANY = 3;

export interface TagRow {
  key: string;
  label: string;
  count: number;
  /** Share of the slice's tagged headlines carrying this tag (0–1). */
  share: number;
  mean: number;
  /** False when `count` is below MIN_HEADLINES_FOR_TOPIC_MEAN: show the count, not the mean. */
  solid: boolean;
}

export interface TagBreakdown {
  /** Headlines with at least one topic. The denominator for every share. */
  tagged: number;
  /** Headlines with `topics` NULL (or empty), left out of every figure. */
  untagged: number;
  /** Every topic with at least one headline, most-covered first; "other" last. */
  topics: TagRow[];
  /** The most-named companies, most first: at most TOP_COMPANIES, each in at least MIN_HEADLINES_FOR_COMPANY headlines. */
  companies: TagRow[];
}

function isTagged(h: Headline): boolean {
  return Array.isArray(h.topics) && h.topics.length > 0;
}

function rows(
  sums: Map<string, { count: number; sum: number }>,
  tagged: number,
  label: (key: string) => string
): TagRow[] {
  return [...sums.entries()].map(([key, { count, sum }]) => ({
    key,
    label: label(key),
    count,
    share: tagged > 0 ? count / tagged : 0,
    mean: count > 0 ? sum / count : 0,
    solid: count >= MIN_HEADLINES_FOR_TOPIC_MEAN,
  }));
}

function add(m: Map<string, { count: number; sum: number }>, key: string, score: number) {
  const a = m.get(key) ?? { count: 0, sum: 0 };
  a.count += 1;
  a.sum += score;
  m.set(key, a);
}

export function tagBreakdown(headlines: Headline[]): TagBreakdown {
  const labels = new Map(TOPICS.map((t) => [t.slug, t.label]));
  const topicSums = new Map<string, { count: number; sum: number }>();
  const companySums = new Map<string, { count: number; sum: number }>();
  let tagged = 0;

  for (const h of headlines) {
    if (!isTagged(h)) continue;
    tagged += 1;
    // A Set guards against a row that repeats a tag; each headline counts once per tag.
    for (const slug of new Set(h.topics)) {
      // A slug no longer in data/topics.json (renamed without a retag) has no
      // label to show; it still counts toward `tagged` but gets no row.
      if (labels.has(slug)) add(topicSums, slug, h.score);
    }
    for (const name of new Set(h.companies ?? [])) add(companySums, name, h.score);
  }

  const topics = rows(topicSums, tagged, (k) => labels.get(k) ?? k).sort(
    (a, b) =>
      Number(a.key === "other") - Number(b.key === "other") ||
      b.count - a.count ||
      a.label.localeCompare(b.label)
  );
  const companies = rows(companySums, tagged, (k) => k)
    .filter((r) => r.count >= MIN_HEADLINES_FOR_COMPANY)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, TOP_COMPANIES);

  return { tagged, untagged: headlines.length - tagged, topics, companies };
}
