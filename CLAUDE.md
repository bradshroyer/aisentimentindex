# AI Sentiment Index

Tracks media sentiment about AI across major tech outlets. Next.js + Supabase + Vercel, with Python scripts for data ingestion.

Live: https://sentimentindex.ai (redirects from labs.bradshroyer.com)

## Architecture

```
Next.js 16 (App Router) → Vercel
Supabase (Postgres)     → headlines + daily_scores + feed_health tables
Python scripts          → fetch/score/export → write to Supabase
GitHub Actions          → ingest + topic tagging several times a day (cron) + weekly dataset export to data/export/
                          (the same run refreshes data/neuralese/) + daily audit of the published weekly notes
```

### Frontend
- `app/page.tsx` — Server component, fetches data from Supabase, emits JSON-LD (WebSite + Dataset).
  Order: `components/HomeLead.tsx` (server-rendered: the week in one sentence with the
  positive and critical shares, the last complete day's strongest story each way with its
  `rationale`, and the 13 outlets on one scale over the last 90 days, which keeps it inside
  live RSS), then the client Dashboard, which takes `components/RecentDays.tsx` (links to the
  10 latest day pages, the weekly note, explainer) as its `summary` slot. The two stories come
  from `fetchExtremeHeadlines(through, through, 1)`: the only rationales on the homepage.
  The sentence's wording and thresholds, and the chart's 7-day average, are in `lib/home.ts`;
  both are headline-weighted, so the number in the text is the one the line ends on. Don't add
  a second week-over-week figure with another weighting (the old hero did, and disagreed).
- `app/methodology/page.tsx` — Methodology (scoring, model choice, pipeline, collection
  eras, weighting table computed at render time, limitations)
- `app/opengraph-image.tsx` — Edge OG image rendering the live index value + 30-day sparkline (static fallback on fetch failure)
- `components/Dashboard.tsx` — Client component, manages state (selectedDate, selectedSource, selectedRange)
- `components/SentimentChart.tsx` — Chart.js: the 7-day average as the line and single days as
  dots (week and month views draw one line), with headline volume in its own strip below on the
  same x axis (stacked axes, never a second scale behind the line). The axis is ±0.4 and steps
  to ±0.6 or ±1 when a visible point needs it. Click a point to filter
- `components/HeadlinesTable.tsx` — Paginated headlines, filtered by day/source
- `components/FilterBar.tsx` — Source dropdown + time range buttons
- `lib/mark.tsx` — the logo mark (a bar each side of zero), used by `app/icon.tsx` and `app/apple-icon.tsx`
- `components/LeaderboardView.tsx` — Outlet ranking; rows for every range are precomputed
  server-side (`lib/leaderboard.ts`) so the page doesn't ship full per-source history
- `components/DayDetail.tsx` — Click a day → score, source breakdown, top movers
- `components/content.tsx` — Server-only presentational pieces (breadcrumbs, source
  table, headline list, month bars, collection-era note, JSON-LD) shared by the
  content pages below
- `components/SiteNav.tsx` — at most six items (Dashboard, Leaderboard, Findings,
  Monthly, Data, Methodology); About, Neuralese, the weekly notes, the Claude connector
  (`/mcp-docs`) and Privacy are linked from the footer

### Content pages (crawlable, zero client JS of their own)
- `app/day/[date]/page.tsx` — One page per day: reading, generated summary, outlet
  table, every headline. The dashboard's day panel links here ("Full day page").
- `app/monthly/page.tsx`, `app/monthly/[month]/page.tsx` — Monthly recaps: calendar
  linking to each day, outlet table with change vs the prior month, a topics table and
  the most-covered companies from the model tags (`lib/topics.ts`; see below), the
  month's strongest headlines, curated events (`data/spike_annotations.json`).
  The topics table counts a headline under each of its one or two topics, leaves out
  `topics IS NULL` rows (counted in a note), and greys out rows under
  `MIN_HEADLINES_FOR_TOPIC_MEAN` (10) without a score. The month's fetch adds `topics`
  and `companies` through its own column list (`fetchMonthHeadlines` in `lib/data.ts`);
  they never go into the shared `HEADLINE_COLUMNS`.
- `app/year/[year]/page.tsx` — Year in review (`/year/2025`, `/year/2026`, "so far"
  through the last complete day): the year-over-year outlet comparison with the
  collection-era note, three weightings, a robustness table that holds the collection
  method fixed (`yearOverYearChecks()` in `lib/stats.ts`), month bars, an outlet slope
  chart (server SVG), notable days, the strongest headlines with rationale
  (`fetchExtremeHeadlines()`), methods and "how to cite". ISR every 6h, refreshed after each ingest.
- `app/weekly/page.tsx`, `app/weekly/[week]/page.tsx` — Weekly notes (`/weekly/2026-W40`),
  rendered from the JSON records in `data/weekly/` (never the `.md`): title, dek, sections
  with numbered citations, picks, the cited headlines, the week's day and outlet tables,
  and a "how this note was made" section. See "Weekly notes" below for what may render.
- `app/findings/page.tsx` + `findings.ts` — Dated, generated findings, each linking to
  the page that shows its number, plus common questions. No FAQPage markup (Google
  shows FAQ results only for gov/health sites). Lead finding per decision D9: every
  outlet lower in 2026 than 2025, always with the collection-era caveat.
- `app/neuralese/page.tsx` — Explainer of the word plus a tracker of the index's own
  coverage of "reasoning transparency", from two committed files. See "Neuralese tracker" below.
- `app/about/page.tsx` — Who runs it (Veteran Design, and Brad as its founder), independence, changelog of everything that moved
  the numbers (add an entry when that happens), corrections. ProfilePage JSON-LD.
- `app/data/page.tsx` — Data & API docs.
- `app/mcp-docs/page.tsx` — MCP server docs: setup (Claude, Claude Code, Inspector), the six
  tools, three example prompts, limits, troubleshooting. Static; limits and page sizes are
  imported from `lib/mcp/` so the page can't drift from the server.
- `app/privacy/page.tsx` — Privacy policy for the site, API and MCP server (required for the
  connector directory). It describes what the code does: if analytics, logging, the data
  cache or the rate limiter change, change this page in the same commit and bump `UPDATED`.
- Day and month pages show `EraNote` (components/content.tsx) when the period touches
  the backfill; the year page has its own collection note.
- `lib/recaps.ts` — aggregation + the generated sentences (every clause restates a
  number already on the page; thresholds stop it narrating noise). `lib/stats.ts` —
  long-range numbers (periods, three weightings, outlet changes, collection-era
  constants and checks), pure functions over `daily_scores` that take the last complete
  day as their end; `scripts/check_claims.py` computes the same figures in Python.
- Never quote the in-progress UTC day in a headline number: use `lastCompleteDay()`
  (lib/api.ts). Copy that quotes a mean names its weighting when it isn't the default
  headline-weighted one. `lib/format.ts` —
  shared formatters/validators.
- Day and month pages use `generateStaticParams() → []` + `dynamicParams`: rendered on
  first request, then ISR-cached. Nothing is prebuilt, so the build doesn't issue a
  Supabase query per day. Links into them set `prefetch={false}` for the same reason
  (a month calendar would otherwise trigger ~30 renders on view).
- Days with fewer than 5 headlines are `noindex` and left out of the sitemap.
- Page metadata goes through `pageMeta()` (lib/site.ts): title, canonical and matching
  Open Graph + Twitter blocks, so a subpage never inherits the homepage's share title.

### Weekly notes (`/weekly`)
`lib/weekly.ts` (server-only) bundles every `data/weekly/*.json` at build time through
`require.context`, so the pages make no database query and a new note needs a commit and
a deploy, not a code change. The note pages are fully static (`dynamicParams = false`: a
week without a visible note is a real 404, and so is `/weekly` while nothing is published).
Because they read no `daily_scores`, they render `<MethodologyFooter />` without the
dataset figures.

**Publication gate.** A note renders only when its record has `"published": true` *and*
passes `gateProblems()`: status `DRAFT`, a recorded fetch time, a completed review with
nothing open, and a `review.text_sha` that still matches the text (a hand edit after the
review hides the note). `scripts/publish_weekly.py` is the only thing that sets `published`, and only for
a note that passes everything `weekly_post.py WEEK --check` checks against the live data.
Publishing is a commit; the 31 notes for 2026-W18 to W48 were published on 2026-12-02. The
Tuesday scheduled task that drafts each new note also runs the publish step when the draft
passes, so merging its PR is what puts that note live. The page cannot see the database, so after a dedupe, rescore or
reaggregate run `python3 scripts/publish_weekly.py` (audit; `--apply` takes down notes
that no longer match) and regenerate what it flags. `.github/workflows/weekly-audit.yml`
runs the same audit daily and opens (or comments on) an issue labelled
`weekly-notes-drift`; it is read-only and never takes a note down itself. It reads with the
`NEXT_PUBLIC_SUPABASE_ANON_KEY` repo secret (added 2026-12-02), falling back to the
service-role key if that is missing. Redrafting a week writes
`published: false` again.

**As-of date.** A note's figures are true as of `provenance.data_fetched_at`, the second its
facts were fetched; the page shows the day ("Figures as of December 2, 2026; later-arriving
headlines are not included"). Feeds sometimes deliver a story weeks after its date, so the
audit, `--check`, `--review` and publishing all compare a note with the data as of that moment
(`facts_for_check()` in `weekly_post.py`): rows whose `timestamp` is later are set aside and
the days they touch are re-aggregated without them, for the week, the week before and the
earlier weeks behind the "since" comparisons. A late headline therefore needs no redraft.
A cited headline deleted or rescored, a dedupe or rescore of older rows that moves a figure,
and a `daily_scores` row that disagrees with its headlines still fail. Never edit
`data_fetched_at`: only a redraft moves it. `timestamp` is ingest time for RSS rows only;
backfill rows hold the publish time, but they end 2026-04-22, before the first note's week.

- Everything that lists notes (sitemap, `feed.xml`, `llms.txt`, the monthly pages, the
  homepage's `RecentDays`, the footer link) uses `publishedNotes()` and shows nothing until
  one is published. The footer is also rendered inside the client Dashboard, so it learns
  whether `/weekly` exists from `components/SiteFlags.tsx`, a context the root layout fills.
- The feed carries only notes written at the time (not `retrospective` ones), so the 2026
  backfill never lands in a reader as 29 new items.
- The pages never render the record's `label`, `review` notes, `failures`, `attempts` or
  `provenance` (except the as-of day); those are for the editor.
- `WEEKLY_PREVIEW=1` (local only; ignored when `VERCEL_ENV=production`) also renders
  unpublished notes that pass the gate, with a banner and `noindex`:
  `WEEKLY_PREVIEW=1 npm run dev`.
- Displayed figures come from the record's frozen display strings (`mean_display`,
  `delta_display`), not recomputed floats, so a table can't disagree with the note's text.

### Neuralese tracker (`/neuralese`)
One page, `revalidate = 86400`, **no database query** (so `<MethodologyFooter />` without
dataset props, and no `credit`: no VD link). `lib/neuralese.ts` (server-only) imports two
committed files from `data/neuralese/`, checks them at module load and fails the build with a
named error when they don't fit (a cited source id that isn't in `sources`, a bad date, a
definition mismatch):

- `curated.json` (hand-edited; `reviewed` is the date of the last revision, shown as "last
  revised"; `first_drafted` is fixed and must not be later) → the header
  definition, the explainer, the "what gets confused with neuralese" table, the dated snapshot, key dates,
  "tracked elsewhere" links and the numbered source list (the Common questions section was cut
  on 2026-12-11: it repeated the explainer, whose headings are already questions). Sources are numbered
  in order of first citation on the page; every `sources` id in the text must exist. Each
  source has `verification` (`primary`/`secondary` + `via`) and a `checked` date. The snapshot
  is past tense and dated on purpose; edit the file and bump `reviewed` to revise it.
- `tracker.json` (written by `scripts/neuralese_tracker.py`, never by hand) → the two count
  tiles, the term table and its generated sentence (`wordSentence()`, with a zero-match and an
  n ≥ 1 form), and the coverage section: count, round-ups, pending, quarter and outlet tables,
  the story list, and "How it reads".
- `labels.json` is the script's decision cache; the page does not import it. The Method
  section's facts about the 2026-12-10 review (one duplicate taken out by hand, one story
  outside the candidate rule added by hand, two MIT Technology Review stories counted on other
  rows' text) are hard-coded copy, and the `--eval` result quoted under "Full method" is in `REVIEW.eval`:
  revisit them when `labels.json` changes in those respects.
- Layout after the 2026-12-11 trim: the story list shows the newest `STORIES_SHOWN` (10) and folds
  the rest into a `<details>`; Method is one summary paragraph plus four Limits, with the full
  account (candidates, history, new stories, explainer drafting, judgment calls, the eval) in a
  `<details>`. Folded text stays in the HTML. Keep `curated.json` prose tight: every source must
  still be cited somewhere (the test fails on an uncited source).

Rules:
- Every number on the page is read from one of the two files; the page only formats. The
  exception is `REVIEW` in `lib/neuralese.ts` (2,242 candidates, 113 shortlisted, so 2,129
  first-pass rejections): fixed facts about the 2026-12-10 review, copied from the `note` in
  `labels.json`. Counts are of what the index collected (the word count says so: a Fox News
  live page outside its feed used the word on 2026-12-09).
- **Definition version.** The printed definition of what is counted is `DEFINITION` in
  `lib/neuralese.ts`, a plain-language copy of `DEFINITION` in the script (the model prompt).
  `DEFINITION_VERSION` there must equal `tracker.definition_version` and the branch keys and
  labels must match, or the build fails. Change the script's definition → bump its version,
  re-check the labels (`--eval`), rewrite the page's copy and bump its number in the same commit.
  `JUDGE_MODEL_ID` likewise mirrors `JUDGE_MODEL` in the script.
- The tracked stories' mean (and the pos/neu/neg bar) shows only from
  `MIN_STORIES_FOR_MEAN` (30) stories, as a simple mean beside the simple mean of all on-topic
  headlines, with the stance-toward-AI caveat, a branch breakdown, and (when
  `meanGapIsNoise()`: the gap is under two standard errors of the stories' scores) a sentence
  that the gap shows nothing. No mean tile, no period or year-over-year
  comparison; the quarter table always carries the collection-era caveat (counts across
  2026-04-23 are not comparable).
- `covered_by` ids on a key date link to `/day/<date>` only when the id is one of the tracked
  stories (the page knows no other headline's date); the rest link nothing.
- Staleness is the one thing that depends on the render date: if `through` is more than `STALE_AFTER_DAYS`
  (21) old, a banner says so. That is why the page is daily ISR and not fully static.
- Registered in `app/sitemap.ts` (`lastModified()` from `lib/neuralese.ts`: the later of
  `reviewed` and `through`, same as the page's JSON-LD `dateModified`), `app/llms.txt/route.ts` and
  the footer (a plain link; the page always exists, so no `SiteFlags` entry). Also linked from the
  homepage (`RecentDays`), `/findings` and `/data` (the `data/neuralese` folder). Own share card
  (`app/neuralese/opengraph-image.tsx` + `twitter-image.tsx`, static, from `tracker.json`). Not in
  `SiteNav` (at its cap), the feed, the about changelog or the API.
- Table wrappers there are `relative overflow-x-auto`: an `sr-only` span inside a table wider
  than a phone otherwise escapes the scroll box and widens the page. The term table overflows at
  390, so its wrapper is `tabIndex={0} role="region" aria-label` (axe `scrollable-region-focusable`).
  JSX: write the space after an expression as `{" "}` (a plain space there has been dropped).

### Attribution and Veteran Design links
The site credits Veteran Design (VD), not a person: the footer on every page reads "Built and
run by Veteran Design" and links to VD, the homepage `WebSite`/`Dataset` and the weekly notes'
`Article` name the VD Organization (`ORG`/`ORG_REF` in `lib/site.ts`) as creator/publisher, and
the citations (`/data`, `CITATION.cff`, `/llms.txt`) name Veteran Design. Brad Shroyer is named
only on /about, as VD's founder, and that page's `ProfilePage` JSON-LD keeps `PERSON` as its
`mainEntity`. VD links are built with
`vdUrl(path, campaign)` in `lib/site.ts`: `utm_source=sentimentindex&utm_medium=referral&
utm_campaign=<page>`, rendered with `rel="noopener"` and no `noreferrer` (VD's GA4 uses
the referrer). Beyond the footer credit they appear only on /about, /methodology and /data.
Keep any other VD link (the "Veteran Design helps teams..." lines) off the dashboard and the
day, week, month and year pages: the neutral data surfaces.

### Look
The theme follows the visitor's system setting until they use the toggle. No decorative
effects: the noise overlay, glows, hover lift, entrance animations and the ✦ ornament were
removed in 2026-12 because they read as AI-generated styling and delayed the text. Don't add
them back.

### Accessibility
Light-mode `--color-positive/negative/accent` are text-strength (AA on white and the
tints); text on an accent fill uses `text-on-accent`, never `text-white`. Every page's
`<main>` has `id="content"` for the skip link in `app/layout.tsx`. Recheck with axe
(light and dark, 1440 and 390) after changing colors or the source listbox.
- `lib/og.tsx` — share cards for day/month pages (edge, plain REST fetch).

### Public API (`app/api/v1/*`, `app/feed.xml`, `app/llms.txt`)
`latest`, `daily`, `daily.csv`, `outlets`, plus an RSS feed (daily readings and the recent
weekly notes) and `/llms.txt` (a guide for
language models with a "current state as of <last complete day>" block; it replaced
`public/llms.txt`). Every route is a **static
route handler** with `revalidate = 21600`: the CDN serves it, and Supabase sees at
most one query per route per 6h no matter how many clients call. That is the whole
cost model — **handlers must not read the request** (query params, headers), which
would make the route dynamic and put the database behind an open endpoint. Add a new
static route rather than a parameter. Shared envelope/headers in `lib/api.ts`; CORS is
also set in `next.config.ts` so cached responses carry it.

### MCP server (`/mcp`, `lib/mcp/`)
A remote MCP server (Streamable HTTP, stateless, read-only, no auth) on
`@modelcontextprotocol/server` v2, documented at `/mcp-docs`. It serves 2026-07-28 clients and,
through the SDK's default `legacy: 'stateless'`, 2025-era clients that open with `initialize`
(those get their answer as one SSE event; that is normal).
- `app/mcp/route.ts` mounts `createMcpHandler` for POST/GET/DELETE (GET and DELETE answer 405)
  plus OPTIONS, behind the Origin check and rate limit in `lib/mcp/guard.ts`.
- `lib/mcp/tools.ts` — the six tools as plain functions over an `McpDataSource`, with zod input and
  output schemas: `get_latest`, `get_daily_series`, `get_outlet_rankings`, `get_day`,
  `search_headlines`, `get_methodology`. They reuse `lib/stats.ts`, `lib/recaps.ts` and
  `lib/leaderboard.ts`. Every response carries `as_of` (the last complete day; summary figures
  never include the in-progress day) and `attribution`. Headlines are title, outlet, date, score,
  reason and URL: **never the RSS summary** (the publisher's text; a deliberate rights decision,
  2026-12-16). Anything that can grow pages with an opaque cursor.
- `lib/mcp/server.ts` — registration: every tool has a `title` and `readOnlyHint: true` (the
  directory rejects tools without them), descriptions say what the tool does and never tell the
  model how to behave. Thrown errors become an actionable `isError` result; never a bare 500.
- **The one exception to the static-API cost model.** MCP calls are POSTs with arguments, so the
  route is dynamic. Every read goes through `unstable_cache` in `lib/mcp/source.ts` (6h, keyed by
  arguments, tag `index-data`, cleared by `/api/revalidate`), so Supabase sees one `daily_scores`
  read per 6h, one read per distinct day and one per distinct search. `searchHeadlines()` in
  `lib/data.ts` is the only new query (title `ilike`, every word ANDed, wildcards stripped).
- Rate limit: per IP, 60/minute and 600/hour, in memory per instance (best effort). Anthropic's
  outbound ranges (claude.ai and Desktop connectors; every Claude user arrives from them) share one
  larger bucket. Don't add a per-IP limit anywhere (Vercel WAF included) that doesn't exempt those
  ranges, or one busy hour locks every Claude user out.
- Origin: requests with no Origin pass; browsers must come from claude.ai, claude.com, this site
  or localhost (Inspector).
- Adding or changing a tool: update `/mcp-docs`, the tests and, once listed, tell Anthropic
  (directory policy: material changes may trigger re-review).
- Tests: `npm test` (vitest; `tests/mcp/`), including a full protocol exchange in both eras.
- **Listings.** Two separate catalogs. `server.json` (repo root) is the listing for the official
  MCP Registry, under `io.github.bradshroyer/ai-sentiment-index`; GitHub's MCP Registry, Glama and
  PulseMCP copy from it. `.github/workflows/publish-mcp.yml` publishes it: manual, main only, no
  secret (GitHub OIDC proves the repo owner). The registry rejects a version it already holds, so
  for a new one bump `SERVER_VERSION` and `server.json`'s `version` together
  (`tests/mcp/registry.test.ts` fails when the file and the code disagree, or when the
  description passes the schema's 100 characters), merge, then run the workflow. The registry does
  not put the server in Claude: that is the Connectors Directory, submitted by hand at
  claude.ai/directory/manage. The README's "MCP server" section repeats the tool list for GitHub
  readers and the catalogs that index the repo; keep it in step with `/mcp-docs`.

### Data layer
- `lib/supabase.ts` — Supabase client (isomorphic; NEXT_PUBLIC vars work in the browser)
- `lib/data.ts` — Server-side fetching (Supabase with local data.json fallback for dev)
- `lib/clientData.ts` — Browser-side on-demand headline slices + shared column list
- `lib/types.ts` — Shared TypeScript types

### Page payload strategy (important)
The server prerenders only the last **35 days** of headlines (`headlinesSince()` in
`lib/data.ts`) — this matches the default 1M view, keeps the page ~1.3MB instead of
growing unboundedly with history, and still server-renders real content for crawlers.
When the user widens the range or selects an older day, `Dashboard` fetches the
missing `[neededSince, loadedSince)` slice from the browser via `fetchHeadlinesRange`
and merges it (dedupe by id). `daily_scores` stays all-time (it's one small row/day),
so the chart renders every range instantly.

Do NOT add `loading.tsx` to any prerendered route. A loading boundary makes Next ship
the skeleton as the visible HTML with the real content in a `<div hidden>` that an
inline script swaps in — crawlers that don't run JS (most AI crawlers, link
previewers) see only the skeleton, every page gets two `<h1>`s, first paint waits for
the whole document, and `notFound()` returns HTTP 200. The site had this until
2026-11; check with `curl -s <url> | grep -c 'hidden id="S:'` (must be 0). Static/ISR
pages gain nothing from a skeleton anyway.

Do NOT reintroduce `useSearchParams()` into the initial render path of any component
under `app/page.tsx` — combined with the implicit Suspense from `loading.tsx`, it
silently turns the prerendered HTML into the loading skeleton (no indexable content).
Deep-link params are applied in a post-mount effect in `Dashboard` instead, which also scrolls
to the chart. State goes back to the URL with `window.history.replaceState`, not
`router.replace` (that refetched the page per click and reset the scroll).

### Refresh after ingest (optional)
`app/api/revalidate/route.ts` — `POST` with `Authorization: Bearer $REVALIDATE_SECRET`
marks stale the pages an ingest can change, plus every API route; the ingest workflow calls it
after writing. `lib/refresh.ts` holds the rules (tested in `tests/refresh.test.ts`): the
whole-series pages (`SITE_PATHS`; add a new one there), the newest 3 days, the dates of headlines
stored in the last 48h (a feed can deliver a story weeks late) with their neighbours, their months
and the month after, and every year page.

**Don't go back to `revalidatePath("/", "layout")` after each ingest.** It expired all ~750 day
and month pages four times a day, and crawlers rebuilt them: ~1,700 day-page rebuilds a day, each
also reading all of `daily_scores`, which led to Supabase's Disk IO warning (2026-12-22). Settled day
and month pages now keep for 7 days; ones within 14 days of today expire in 6h. Both read the
series through `getSharedDailyScores()` (`lib/data.ts`), which has **no cache tag on purpose**: a
page inherits the tags of the caches it reads, so a tag cleared by the ingest would expire the
whole archive again. The footer totals on an old day page can lag by up to about two weeks.

After a **rescore, dedupe, reaggregate or retag**, run the "Refresh the whole site" workflow
(`refresh-site.yml`; it calls the route with `?scope=all`), or old pages keep the previous numbers
for up to two weeks.

Inert until the secret exists in **both** Vercel (env var) and GitHub (repo secret);
without it pages simply wait out the 6h ISR window. The workflow step never fails
the run, and it (with the IndexNow ping after it) also runs after an ingest that exits
nonzero, since a dark feed fails every run while the other outlets' rows are still written.
`update.yml` has a `concurrency: ingest` group, so a manual run waits for a scheduled one.

### Python scripts (in `scripts/`)
- `fetch_and_build.py` — RSS fetch + Claude/VADER scoring → upsert to Supabase
- `export_data.py` — dump both tables to `data/export/` (JSON + CSV); run weekly by
  `.github/workflows/export.yml`, which commits the output. This is the backup for
  `headlines` (RSS has no backfill) and the public dataset linked from /methodology.
  Exports `topics`, `companies`, `tagged_by` (`;`-joined in the CSV), not `companies_other`;
  columns are documented in `data/export/README.md`.
- `rescore.py` — re-run Claude over `scored_by='vader'` fallback rows (default) or every
  row not on the current model (`--all`), then re-aggregate. Dry run by default; `--apply` to
  write (saves the overwritten scores to a git-ignored `rescore-backup-*.csv` first). `--batch`
  uses the Message Batches API at half price; if interrupted, rerun the *same* command — it
  resumes from `.rescore_batches.json` instead of paying for new batches.
- `reaggregate.py` — rebuild `daily_scores` from `headlines` (e.g. after retiring a
  source). Dry run by default; `--apply` to write, `--since` to limit.
- `dedupe_urls.py` — delete stored duplicates of one article (same outlet + `normalize_url`,
  dated within `URL_DEDUP_DAYS`), keeping the RSS row, then the lowest id. Dry run by default;
  `--apply` backs the rows up to a git-ignored `dedupe-backup-*.csv` first. Run
  `reaggregate.py --apply` after. 1,178 rows removed on 2026-12-02.
- `weekly_post.py` — drafts the weekly notes shown at `/weekly` once published. It freezes a week's facts,
  has Opus draft a cited note and validates it into `data/weekly/` with `"published": false`. A second call then reviews the draft against
  its cited headlines (attribution, dropped hedges, unsupported details) and sends findings back for up
  to two rewrites; sensitive passages are listed "For the editor" in the .md. About $0.40–0.50 a week
  in all. `--review WEEK` runs that step on a saved draft. The facts go stale whenever the data under
  them changes (dedupe, rescore, reaggregate; not a headline that arrives late, see "As-of date"), so run
  `--check WEEK` before merging a note: it rebuilds the facts as of the draft's fetch and lists every visible difference, re-runs the validator on the saved text and requires a
  passed review. Regenerate on drift. The validator also rejects causal claims about the index ("X
  lifted the week") and a superlative that drops its "among outlets with at least 10 headlines".
- `publish_weekly.py` — the publish step for weekly notes: runs the `--check` conditions against the live
  data and sets `"published": true` (plus `published_on`, the record's `label` and the first line of the
  `.md`) on notes that pass. Dry run by default; `--apply` to write. `WEEK...` or `--all` to publish, no
  argument to audit the published notes (exit 1 and, with `--apply`, a take-down for any that drifted),
  `--unpublish WEEK --apply` to take one down. No API call. Commit the changed files to go live.
- `tag_topics.py` — tag-only pass that gives each on-topic headline 1–2 topics (main first) and
  the companies it is about, from the fixed lists in `data/topics.json` (18 topics + `other`,
  30 companies with canonical names; that file is the single source for the prompt and the
  output schema). Writes only `topics`, `companies`, `companies_other`, `tagged_by`
  (migration 009) — never a score column, never `daily_scores`. Tags on-topic rows from active
  outlets where `topics IS NULL`. Dry run by default; `--apply --batch` tags everything untagged
  (resumable via `.tag_batches.json` like rescore; rerun the *same* command if interrupted).
  The batch path stops before submitting if the prompt does not cache (uncached, a full pass
  would cost ~10× more); `--budget` cannot stop a batch once submitted. After editing
  `data/topics.json` (a slug, definition or tie-breaker), retag with `--force --apply --batch`
  — it backs the old tags up to a git-ignored `tag-backup-*.csv`. Pilot tools:
  `--from-export --sample N --out f.jsonl` and `--compare a b`. Model: Opus 5.5 at low effort
  (same topics on a rerun 96.5% of 200 pilot headlines; Haiku 5.5 was 83% and noisier on
  second topics). History was tagged on 2026-12-02: all 29,855 on-topic rows, $29.26 via
  `--batch` (~$0.001/headline; the prompt was read from cache on every batch request),
  99.6% with a real topic, 32% with two. A three-grader check of 40 random rows found no
  wrong topic and one wrong company tag (a background mention); background company mentions
  are the known weak spot. **New rows are tagged after each ingest**: `update.yml` runs
  `tag_topics.py --apply --since <30 days ago> --limit 300 --budget 1.00` (direct calls) between the
  ingest and the revalidate call (also after an ingest that exits nonzero), with `continue-on-error`, so a failed tag step never fails the
  run and the next run catches up whatever it missed. The script exits nonzero when most of a
  run's rows fail, and the workflow then opens (or comments on) a `tagging-failure` issue.
  Rows a rescore brings back on-topic have `topics = NULL`; after a rescore, run
  `tag_topics.py` (dry run) then `--apply --batch` to tag them, since the workflow only reaches 30 days back. Keep all three bounds on that step: a plain
  `--apply` tags every untagged row with direct calls (~$0.002 each) and cannot see a local
  `.tag_batches.json`. Ongoing cost about $5/month: ~$3.40 in calls (~1,800 on-topic headlines a
  month) plus ~$1.80 in prompt-cache writes (one 3,009-token write per run that has rows to tag).
  The monthly pages read the tags (`lib/topics.ts`).
  Tests: `python3 -m unittest scripts/test_tag_topics.py`.
- `neuralese_tracker.py` — builds the data behind `/neuralese` from an export file on disk
  (`data/export/headlines.json` by default; `--export PATH`), never the database. Counts the
  literal terms (`TERMS`) over title + summary, picks candidates (topics `safety`/`science`, or
  two keyword regexes over title + summary + rationale), judges every candidate with no label,
  whatever its date (one Opus 5.5 low-effort call each over title, summary and rationale,
  structured output, cached prompt; Haiku 5.5 on a refusal) against `DEFINITION`, and rebuilds
  `data/neuralese/tracker.json`. `through` = the earliest of the export's latest date, the day
  before its newest ingest `timestamp` and the day before `--today`: the last day that was
  complete when the export was taken, so a later hand rerun on the same file gives the same
  answer (the Sunday run usually ends on Friday, on Saturday only if an ingest landed after
  midnight). `data/neuralese/labels.json` is the decision cache, with an entry for every
  candidate through `reviewed_through` (2026-12-09): `by: "review"` (112, the 2026-12-10
  vote on the 113 shortlisted), `"first-pass"` (2,129, rejected by one reader at the recall
  pass, never voted on; `--eval` does not sample them), `"hand"` (an override with a required
  `reason`, never rejudged; two so far: #21374, a duplicate taken out, and #39791, added from
  outside the candidate rule), a model id (later runs), `"term"` (title or summary uses the
  word "neuralese": in without a call). A candidate with no entry is pending. Entries are
  checked (`label_problem()`) before any model call. Round-ups ("The Download: …") are listed
  but not counted. Dry run by default (still calls the model for up to 20 rows unless
  `--no-model`); `--apply` to write, `--limit`, `--budget`, `--max-seconds` (no new call after
  N seconds; the rest stay pending), `--today`, `--eval` (re-judge the review labels, all
  matches and as many rejections, `--limit` split evenly; prints agreement, writes nothing; run
  2026-12-10: 89/92 agreed for $0.24, figures in `REVIEW.eval`; rerun after changing the
  definition, model or effort). `--apply` refuses to move
  `tracker.json` to an earlier `through` (pull the latest export first) and refuses an export
  without topic tags (exit 1; a dry run only warns). About $0.0035 a call (a normal week has
  ~30 candidates, a busy one over 100). Runs weekly in `export.yml` between the export and its
  commit (`--apply --limit 200 --budget 1.00 --max-seconds 180`, `continue-on-error`, 5-minute
  timeout; the commit adds `data/neuralese`); the script exits nonzero when most calls fail or
  it cannot call the model, and the workflow then opens (or comments on) a `neuralese-tracker`
  issue. Tests: `python3 -m unittest scripts/test_neuralese_tracker.py`
  (includes validators for the committed `curated.json`, `labels.json` and `tracker.json`).
- `schema.sql` — Supabase table definitions + RLS policies
- `migrations/` — incremental SQL migrations applied via Supabase SQL editor

### Pipeline guardrails
- `requirements.txt` is pinned — CI installs fresh 4×/day, so bump versions
  deliberately and test locally before committing.
- Feed health: feedparser doesn't raise on HTTP errors (a dead feed = zero entries),
  so `fetch_and_build.py` tracks consecutive zero-entry runs per source in the
  `feed_health` table and exits nonzero once a feed is dark ~2 days
  (`FEED_DARK_THRESHOLD`), firing the workflow's ingestion-failure issue. It also
  fails the run when a feed still returns entries but its newest one is older than
  `FEED_STALE_HOURS` (96; 48 false-alarmed on quiet holiday weekends) — a frozen mirror serving HTTP 200. Staleness works from
  in-memory data; the table (migrations 005/006) only adds the run counter and
  `last_entry_at`. Degrades to a warning if the table is missing.
- Ingest is insert-only (`ignore_duplicates`): a headline already in the table is never
  rescored or overwritten by a later run. Only `rescore.py` rewrites scores.
- One row per story: the DB key is (title_normalized, source, date), so an outlet editing a
  headline used to create a second row. Ingest now also skips an entry whose outlet already
  has the same article URL (query string ignored) dated within `URL_DEDUP_DAYS` (1) — the
  first wording wins. Wider gaps (monthly deal pages, live hubs) are kept as separate rows.
- Claude scoring uses structured outputs (no prefill/temperature — current models reject both);
  the SDK retries 429/529/5xx (`max_retries=5`); a safety refusal is retried once on
  `CLAUDE_FALLBACK_MODEL`; other failures fall back to VADER for that headline. `scored_by`
  records whichever actually scored it.
- The API credit is finite. If Claude fails for most of a run (spent balance, revoked key,
  spend cap) the headlines are still saved with VADER scores, but the run exits nonzero so the
  ingestion-failure issue fires; after 3 consecutive failures it stops calling Claude for that
  run. Fix the account, then `python3 scripts/rescore.py --apply` re-scores the VADER rows.
- `claude_request()` is the one request body shared by ingest and rescore. The system prompt +
  schema (~960 of ~1,120 input tokens per headline) carries `cache_control`, so every call after
  the first in a run reads it at 5% of the input price — don't move per-headline text into it.

## Key Design Decisions

### Sentiment: Claude Opus (primary) + VADER fallback
Headlines are scored using Claude Opus (`claude-opus-5-5`, effort `medium`, structured JSON output) for context-aware sentiment classification on a -1.0 to +1.0 scale (anti-AI to pro-AI). Claude scores the *stance toward AI*, not just word valence — e.g., "Anthropic Wins Court Order Pausing Ban" scores positive because it's a win for an AI company, even though words like "ban" and "court" sound negative.

If `ANTHROPIC_API_KEY` is not set, scoring falls back to VADER + domain-specific adjustments (`POSITIVE_BOOSTS`, `NEGATIVE_BOOSTS`, `CONTEXT_OVERRIDES` dicts with word-boundary regex matching). VADER compound score is always stored as `score_raw` regardless of which scorer is used.

Scores title + summary together (not just title) for better context.

**Relevance:** the same call returns `about_ai` (migration 007). The RSS keyword filter lets
through stories where AI is incidental (phone reviews, buying guides); rows with
`about_ai = false` stay in `headlines` for audit but `aggregate_daily()` skips them and
`lib/data.ts` / `lib/clientData.ts` filter them out. NULL (VADER fallback, unjudged) counts as relevant.

**Rationale:** the same call also returns `rationale` (migration 008), one short sentence giving
the reason for the score; NULL on VADER rows. It is shown under each headline on the day pages
only: `fetchDayHeadlines()` in `lib/data.ts` selects it, and the shared `HEADLINE_COLUMNS` must
not (it would add ~200KB to the homepage payload). It is in the public export. Wording was
picked on the gold set by blind judging; rerun `python3 scripts/eval_scorer.py` after any
prompt change — adding the rationale left sentiment error unchanged (0.06 vs 0.05).

**Maker bias:** `python3 scripts/eval_name_swap.py` reports the 2026-12-16 name-swap test (600 headlines,
Anthropic ↔ OpenAI; same story +0.015 [+0.009, +0.020] higher as Anthropic; scores in
`data/eval/name-swap-2026-12.json`). `--run OUT.json` rescores the same headlines (~$2.40, writes nothing to
the database). Rerun after a model or prompt change and update the figures hard-coded on
/methodology (`#name-swap` and the Limitations entry). Any page that compares companies treats an
Anthropic–OpenAI difference of 0.02 or less as no difference.

**Model changes:** Haiku 4.5 → 5.5 happened 2026-10 after a 300-headline comparison against
Opus 5.5 as reference (5.5 sentiment MAE 0.08 vs 0.14; caught all off-topic rows). Haiku 5.5
rejects `temperature` and assistant prefill — use `output_config.format`. Haiku 5.5 → Opus 5.5
happened 2026-12 after a 120-headline sample was scored against a blind three-rater Fable 5.2
reference: Opus 5.5 sentiment MAE 0.05 vs 0.10 for Haiku 5.5 and it dropped no real AI stories
as off-topic (Haiku dropped 3 of 109); Sonnet 5.5 was no better than Haiku (0.09, with a +0.05
positive bias), and effort level made no measurable difference on Opus. The rescore (33,590
rows, $43.72 via `--batch`, no refusals) raised the average daily reading from +0.03 to +0.07
with the daily series correlating 0.97 old-to-new; 856 stories came back on-topic and 328 went
off. A blind audit preferred the new score on 163 of 180 votes over the largest changes, but
found Opus inclusive on borderline relevance (raters agreed with only about half of the
restored stories) — the place to look if the relevance wording is revisited. After changing the
model, run `python3 scripts/rescore.py --all` (dry run) then `--all --apply --batch` to rescore
history (resumable; skips rows already on the current model) so the chart has no seam. After
changing only the prompt, use `--force --apply --batch` instead: `--all` selects by model id and
would find nothing to do. Rollout order for either: apply any migration, rescore, merge to main,
then after the first ingest on the new code run `--all --apply` once more to catch rows the old
code ingested in between, and trigger the export workflow so the public dataset matches.

**Why Claude over VADER:** VADER is lexicon-based and had a 62% direction agreement with Claude in testing. Key failures: substring matching ("ban" matched "bank", "banking"), context blindness (couldn't tell "wins court order pausing ban" is positive), and poor handling of news/legal language. Opus 5.5 with the cached prompt and the rationale costs about $0.0023 per headline — roughly $4–5/month at ~1,800 new headlines a month (Haiku 5.5 was ~$0.20/month). A full-history rescore through `--batch` is about $0.0012 per headline (~$40 for 33,600 rows in 2026-12).

### Data sources
13 active RSS feeds — TechCrunch, NYT, The Verge, Ars Technica, Wired, BBC, Guardian, MIT Tech Review, Bloomberg, ZDNet AI, CNBC Tech, NPR Technology, Fox News Tech

**Retired:** VentureBeat AI (last data 2026-09-03). Its Feedburner feed froze (HTTP 200, stale items) and the direct venturebeat.com feeds sit behind a Vercel bot challenge. Retired sources are marked `"active": false, "retired": "YYYY-MM-DD"` in `data/sources.json` and are hidden from the site entirely: Python skips them at ingest *and* `aggregate_daily()` leaves them out of `daily_scores`; `lib/data.ts` / `lib/clientData.ts` filter their headlines out of every fetch; `SOURCES` in `lib/types.ts` is active-only. A retired source's rows stay in the `headlines` table unless deleted, and `export_data.py` leaves them out of the public export (they are not rescored on model changes, so they would sit there on stale scores). VentureBeat's 1,982 rows were deleted from the database on 2026-12-01 since the feed is not coming back; the last copy is `data/export/headlines.json` at commit `3a6db42`. After retiring a source, run `python3 scripts/reaggregate.py` (dry run) then `--apply` to rebuild historical `daily_scores` without it (VentureBeat's removal shifted the index by −0.022 on average). To bring a source back, fix its `rss`, delete those two keys, and reaggregate.

Ingestion is RSS-only. A NewsAPI.ai (Event Registry) backfill script existed earlier and supplied the history before live collection: headlines dated 2025-01-01 → 2026-04-22. Live RSS began 2026-03-25 and overlaps it, so 03-25 → 04-22 hold both, and RSS is the only source from 04-23 (constants in `lib/stats.ts`; disclosed on /methodology#collection-eras and in the export's `collection` column). It was then removed — over 14 days of routine operation it contributed zero new headlines (RSS covers each ingest window fully), so it wasn't worth the paid quota. The two methods pick different stories (RSS reads about +0.08 higher on matched outlet-days), so any comparison across spring 2026 carries the collection-era caveat.

### Database (Supabase)
Three tables:
- `headlines` — id, title, summary, url, source, date, timestamp, score_raw, score, scored_by, about_ai, rationale, topics, companies, companies_other, tagged_by (UNIQUE on title_normalized+source+date). The four tag columns (migration 009) are written only by `tag_topics.py`; `companies` holds canonical names safe to build pages on, `companies_other` is uncanonical free text for spotting names to promote.
- `daily_scores` — date (PK), mean, count, pos, neg, neu, sources (JSONB), by_source (JSONB)
- `feed_health` — source (PK), last_ok, last_entry_at, consecutive_failures (per-feed dark/stale detection; migrations 005, 006)

IMPORTANT: Don't `json.dumps()` JSONB fields before upserting — supabase-py handles serialization automatically. Double-encoding causes string-instead-of-object bugs.

### Chart interaction
Click a data point → filters headlines to that day and highlights the point. Click again or click empty area to deselect. A link to exactly `/` always opens the default view, from any page (`lib/homeLink.ts`: Next can otherwise bring back the query the page was first opened with). Source filter + time range interact with the selection.

Notable days from `data/spike_annotations.json` are marked with small ▲/▼ triangles on a
rail **above** the plot (diamond when a week/month holds both directions); the label shows
in the tooltip, the blurb in the day panel. Keep it that quiet — an earlier version with
on-chart labels, dots on the line and tooltip blurbs was removed for fighting the data.

## How to Run

```bash
# Install dependencies
npm install
pip install -r requirements.txt

# Dev server (uses Supabase if env vars set, falls back to data.json)
npm run dev

# TypeScript tests (MCP server, page refresh rules)
npm test

# Fetch new headlines
python scripts/fetch_and_build.py
```

## Environment Variables

- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase publishable key (safe for browser)
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase secret key (Python writes only)
- `REVALIDATE_SECRET` — optional; shared secret for `/api/revalidate` (Vercel env + GitHub secret)
- `ANTHROPIC_API_KEY` — Anthropic API key for Claude scoring (falls back to VADER if not set)

## Known Limitations

- RSS feeds only retain ~1 week of history, and there is no backfill source, so headlines are permanently lost if the scheduled ingest misses a window for longer than that. The weekly `data/export/` commit backs up what's already in the DB, but can't recover never-ingested headlines.
- Claude Opus scoring costs about $4–5/month in API credit (topic tagging adds about $5/month); falls back to VADER if API key not set or API errors (and alerts when most of a run fell back)
- VADER fallback uses word-boundary regex for domain adjustments but still lacks context awareness

## Future Directions (planned)

- Additional structured fields from Claude (future_outlook, topic category, etc.)
- Per-source pos/neg/neu in `daily_scores.by_source` (would remove the dashboard's
  need for raw headlines when computing source-filtered stacked bars)

- `/topic/<slug>` and `/company/<slug>` pages from the tags (history is tagged)

Shipped from earlier versions of this list: per-day pages, monthly recaps, public
JSON/CSV API, RSS feed of the index, trend insights line, DayDetail
explainability panel, 7-day moving average, custom domain (sentimentindex.ai).
