# AI Sentiment Index — dataset

Every headline behind [sentimentindex.ai](https://sentimentindex.ai) and the daily
index computed from them. Coverage starts 2025-01-01, but live collection only
began on 2026-03-25: earlier headlines were collected after the fact from a
news-search API (see "Two collection eras" under
[Things to know](#things-to-know-before-using-it) and the `collection` column).
This folder is regenerated weekly by
[`scripts/export_data.py`](../../scripts/export_data.py); for the live series use
the [API](https://sentimentindex.ai/data).

| File | Rows | What |
|---|---|---|
| `daily_scores.json` | one per day | The index: daily mean, counts, per-outlet breakdown |
| `headlines.csv` | one per headline | Every scored headline |
| `headlines.json` | one per headline | The same rows as a JSON array (one row per line) |

## `headlines.*`

| Field | Type | Meaning |
|---|---|---|
| `id` | int | Stable row id |
| `date` | YYYY-MM-DD | Publication date (UTC) from the RSS feed or the news-search API; ingest date if the feed gave none |
| `timestamp` | ISO 8601 | Depends on `collection`. `backfill` rows: the article's publish time from the news-search API (UTC, whole seconds). `rss` rows: when the pipeline ingested the row (UTC, fractional seconds), not the publication time |
| `source` | string | Outlet name |
| `title` | string | Headline as published (from the RSS feed, or from the news-search API for `backfill` rows) |
| `summary` | string / null | `rss` rows: the feed's description, when it provided one. `backfill` rows: the first 500 characters of the article body |
| `url` | string / null | Link to the article |
| `score` | float, −1.0 … +1.0 | Stance toward AI: −1 anti-AI, +1 pro-AI. **This is the index input.** |
| `score_raw` | float, −1.0 … +1.0 | VADER compound score for the same text, kept for comparison |
| `scored_by` | string / null | Model that produced `score` (e.g. `claude-opus-5-5`; `claude-haiku-5-5` for a headline the primary model's safety filter declines); `vader` for lexicon fallback rows |
| `about_ai` | bool / null | `false` = the scorer judged AI incidental to the story; these rows are **excluded from the index**. `null` = not judged, counted as relevant |
| `rationale` | string / null | One-line reason for the score from the scoring model; `null` for rows scored before December 2026's rescore reaches them and for `vader` fallback rows |
| `collection` | `backfill` / `rss` | How the headline was collected (see below). **Derived at export, not stored in the database:** `backfill` if `timestamp` has whole seconds (matches `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\+00:00\|Z)$`), otherwise `rss` |

`score` measures *stance toward AI*, not the tone of the words: "Anthropic Wins Court
Order Pausing Ban" is positive. Title and summary are scored together.

## `daily_scores.json`

| Field | Type | Meaning |
|---|---|---|
| `date` | YYYY-MM-DD | Day |
| `mean` | float | Mean `score` over the day's on-topic headlines from active outlets |
| `count` | int | Headlines in the mean |
| `pos` / `neg` / `neu` | int | Headlines above +0.05, below −0.05, in between |
| `sources` | string[] | Outlets with at least one headline that day |
| `by_source` | object | Per outlet: `{ "mean": float, "count": int }` |

## Things to know before using it

- **Headline-weighted.** Every headline counts once, so outlets that publish more
  move the daily mean more. Use `by_source` for a volume-neutral view.
- **Retired outlets.** VentureBeat AI (through 2026-09-03) is not in these files or in
  `daily_scores` — its feed froze and the outlet was removed from the index. Its rows
  were dropped from `headlines.*` and deleted from the database in December 2026;
  commit `3a6db42` of this folder is the last one that has them, on an older
  model's scores. To reproduce the index, drop rows
  with `about_ai = false`.
- **One model's judgment.** Each score is a single LLM reading. Aggregates are more
  trustworthy than any individual row.
- **Two collection eras.** Headlines dated 2025-01-01 to 2026-04-22 come from a
  backfill through a news-search API (NewsAPI.ai), run in March and April 2026,
  which searched each outlet's whole website for AI terms. Live collection from
  each outlet's RSS feed (its technology section where it has one) began
  2026-03-25 and is the only source from 2026-04-23. The two overlap from
  2026-03-25 to 2026-04-22; 5 RSS rows are dated a little earlier (old items still
  in a feed). The methods pick somewhat different stories, and
  backfill rows were scored on a longer excerpt (title + first 500 characters of
  the body, against the feed's short description for RSS). The text makes no
  measurable difference: 240 stories collected by both methods scored −0.009
  apart on average (95% interval −0.024 to +0.006). The story selection does:
  where both methods collected different headlines from the same outlet on the
  same day (161 outlet-days), RSS read 0.08 higher (95% interval +0.02 to +0.14).
  As of 2026-12-02, 17,326 of 29,820 on-topic rows (19,308 of 32,484 in all) are
  `backfill`. Filter on `collection` to compare like with like. Details:
  <https://sentimentindex.ai/methodology#collection-eras>
- **One row per story.** Rows with the same outlet and article URL dated within a
  day of each other are one story (an edited headline, or a story both collection
  methods found). 1,178 such duplicates were deleted on 2026-12-02, keeping the
  RSS copy and the first wording, and ingest now skips them. The deleted rows are
  in this folder's git history (the 2026-12-01 export).
- **Gaps can't be recovered.** The backfill is no longer run, and RSS feeds keep
  about a week of history, so a missed ingestion window is gone for good and a few
  days are thinner than their neighbours.
- **Rescoring.** When the scoring model changes, the full history is rescored so
  the series has no seam. `scored_by` tells you which model produced each row.

Full methodology: <https://sentimentindex.ai/methodology>

## License and citation

Scores, aggregates and code: MIT. Headline titles and summaries remain the property
of their publishers and are included for research and reference.

> Shroyer, B. AI Sentiment Index: daily media sentiment toward AI. https://sentimentindex.ai
