#!/usr/bin/env python3
"""Tag headlines with topics and companies. Tag-only: never touches scores.

One small Claude call per headline returns 1-2 topics from the fixed list in
data/topics.json, the companies from the fixed list that the story is about,
and up to three other companies as free text. The only columns this script
ever writes are topics, companies, companies_other and tagged_by; score,
score_raw, about_ai, rationale and scored_by are never in an update, and
daily_scores is not touched (row_update() and its test enforce that).

Rows tagged: on-topic (about_ai is not false), active outlets, topics IS NULL.
Dry run by default (tags a small sample, writes nothing, reads with the anon
key when it is set):

    python3 scripts/tag_topics.py                       # 20 untagged rows, dry run
    python3 scripts/tag_topics.py --apply --batch       # tag everything untagged
    python3 scripts/tag_topics.py --force --apply --batch   # after changing the topic list

Pilots read the committed export instead of the database:

    python3 scripts/tag_topics.py --from-export --sample 200 --out run1.jsonl
    python3 scripts/tag_topics.py --compare run1.jsonl run2.jsonl

--batch sends the work through the Message Batches API: 50% off, results
usually within the hour (24h at most). The script waits for them. If it is
interrupted, run the SAME command again: it picks the submitted batches back
up from .tag_batches.json rather than paying for new ones, and refuses to run
a different --batch command until those results are used or the file is
deleted. (Same pattern as rescore.py.)

An estimate of the spend is printed before any call is made; --budget stops
the run if the estimate goes over it, and direct calls also stop once the
running total reaches it. It cannot stop a --batch run: once batches are
submitted, their cost is committed.

--force --apply first saves the tags it is about to overwrite to
tag-backup-<timestamp>.csv in the repo root (git-ignored). A first pass has
nothing to save: untagged rows hold NULLs.
"""

import argparse
import csv
import hashlib
import html
import json
import os
import random
import re
import threading
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Optional

from fetch_and_build import RSS_FEEDS, _get_claude_client, get_supabase

ROOT = Path(__file__).resolve().parent.parent
TAXONOMY_PATH = ROOT / "data" / "topics.json"
EXPORT_CSV = ROOT / "data" / "export" / "headlines.csv"
BATCH_STATE = ROOT / ".tag_batches.json"

# Opus 5.5 at low effort, approved 2026-12-02. On 200
# headlines spread over every month and outlet (2026-12), tagged twice per
# configuration:
#                     same topics   same main topic   vs Opus:      $ per headline
#                     on a rerun    on a rerun        main topic    (direct calls)
#   Opus 5.5 low        97%           99%               -             0.0019
#   Haiku 5.5 low       83%           96%               83%           0.0001
#   Haiku 5.5 medium    79%           93%               88%           0.00016
# Haiku picks a defensible main topic most of the time but adds a second topic
# to ~58% of headlines (Opus: 39%) and changes its mind about it between
# runs. In a 40-headline hand check, 3 Haiku rows had a clearly wrong topic,
# no Opus rows did. The other model takes over when one declines a headline
# (safety refusals differ by model). --model / --effort override both.
TAG_MODEL = "claude-opus-5-5"
TAG_FALLBACK = {"claude-haiku-5-5": "claude-opus-5-5", "claude-opus-5-5": "claude-haiku-5-5"}
TAG_EFFORT = "low"
# Thinking counts toward this. Pilot output averaged 35 tokens on Opus and
# 100 on Haiku (230 at medium effort).
TAG_MAX_TOKENS = 2048

MAX_TOPICS = 2
MAX_COMPANIES = 5
MAX_OTHER_COMPANIES = 3
NAME_MAX_CHARS = 60

# The only columns this script may write. Nothing score-related, ever.
TAG_COLUMNS = ("topics", "companies", "companies_other", "tagged_by")
SCORE_COLUMNS = ("score", "score_raw", "about_ai", "rationale", "scored_by")

PAGE = 1000
DRY_RUN_SAMPLE = 20
BATCH_CHUNK = 10_000  # API limit is 100,000 requests / 256 MB per batch
BATCH_POLL_SECONDS = 60

# $ per million tokens (input, output, cache read). Cache writes bill at 125%
# of input (5-minute) or 200% (1-hour, used around batches). Batches are half
# price.
PRICES = {"claude-opus-5-5": (4.00, 20.00, 0.20), "claude-haiku-5-5": (0.10, 0.50, 0.01)}
# $ per headline on direct calls at low effort, measured on the pilot (prompt
# read from cache, ~2,700 of ~2,900 input tokens); only for the estimate
# printed before a run. --batch halves it, if its requests hit the cache as
# rescore.py's did.
EST_USD_PER_HEADLINE = {"claude-haiku-5-5": 0.0001, "claude-opus-5-5": 0.0019}

# ---------------------------------------------------------------------------
# Taxonomy (data/topics.json is the single source; the site will read it too)
# ---------------------------------------------------------------------------

with open(TAXONOMY_PATH) as _f:
    TAXONOMY = json.load(_f)

TOPICS: list[dict] = TAXONOMY["topics"]
TOPIC_SLUGS: list[str] = [t["slug"] for t in TOPICS]
COMPANIES: list[dict] = TAXONOMY["companies"]
COMPANY_NAMES: list[str] = [c["name"] for c in COMPANIES]


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def alias_key(name: str) -> str:
    """Spelling-insensitive key: "Open AI", "OpenAI" and "open-ai" all match."""
    return re.sub(r"[^a-z0-9]+", "", name.lower())


# alias key -> canonical company name ("chatgpt" -> "OpenAI").
COMPANY_BY_KEY: dict[str, str] = {}
for _c in COMPANIES:
    for _name in (_c["name"], *_c.get("aliases", [])):
        COMPANY_BY_KEY[alias_key(_name)] = _c["name"]

_CORP_SUFFIX = re.compile(
    r",?\s+(inc|corp|corporation|ltd|llc|plc|co|company|group|holdings)\.?$", re.I)


def clean_company_name(raw) -> str:
    """Tidy a free-text company name: entities, whitespace, quotes, a trailing
    possessive and corporate suffixes ("Arm Holdings Plc" -> "Arm")."""
    name = " ".join(html.unescape(str(raw or "")).split()).strip(" .,;:\"'“”‘’")
    name = re.sub(r"[’']s$", "", name)
    prev = None
    while prev != name:
        prev = name
        name = _CORP_SUFFIX.sub("", name).strip(" ,.")
    return name[:NAME_MAX_CHARS].strip()


def normalize_tags(parsed) -> Optional[dict]:
    """Validate a model answer against the fixed lists.

    Returns {"topics", "companies", "companies_other"}, or None when the answer
    is unusable (so the row is retried instead of being stored as "other").
    - topics: known slugs only, in the model's order (main topic first), at
      most MAX_TOPICS; "other" only when nothing else survives.
    - companies: canonical names from the fixed list. Aliases and spelling
      variants are folded in ("Open AI", "ChatGPT" -> "OpenAI"), including
      ones the model put under other_companies.
    - companies_other: cleaned free text, case-insensitively deduplicated.
      Exploratory only: names here are NOT canonical across rows.
    """
    if not isinstance(parsed, dict) or not isinstance(parsed.get("topics"), list):
        return None

    topics: list[str] = []
    for t in parsed["topics"]:
        slug = str(t).strip().lower()
        if slug in TOPIC_SLUGS and slug not in topics:
            topics.append(slug)
    real = [t for t in topics if t != "other"]
    topics = real[:MAX_TOPICS] or ["other"]

    companies: list[str] = []
    others: list[str] = []
    seen_other: set[str] = set()

    def listed(field) -> list:
        value = parsed.get(field)
        return value if isinstance(value, list) else []

    for raw in listed("companies") + listed("other_companies"):
        name = clean_company_name(raw)
        key = alias_key(name)
        if not key:
            continue
        canonical = COMPANY_BY_KEY.get(key)
        if canonical:
            if canonical not in companies:
                companies.append(canonical)
        elif key not in seen_other:
            seen_other.add(key)
            others.append(name)

    return {
        "topics": topics,
        "companies": companies[:MAX_COMPANIES],
        "companies_other": others[:MAX_OTHER_COMPANIES],
    }


def row_update(result: dict) -> dict:
    """The database update for one tagged row: the tag columns and nothing else."""
    update = {
        "topics": result["topics"],
        "companies": result["companies"],
        "companies_other": result["companies_other"],
        "tagged_by": result["model"],
    }
    if set(update) != set(TAG_COLUMNS) or set(update) & set(SCORE_COLUMNS):
        raise RuntimeError(f"refusing to write columns {sorted(update)}")
    return update


# ---------------------------------------------------------------------------
# The request
# ---------------------------------------------------------------------------


def _company_line(c: dict) -> str:
    aliases = [a for a in c.get("aliases", []) if alias_key(a) != alias_key(c["name"])]
    return f"{c['name']} ({', '.join(aliases)})" if aliases else c["name"]


def build_prompt() -> str:
    topic_lines = "\n".join(
        f"- {t['slug']}: {t['label']} — {t['definition']}." for t in TOPICS)
    company_lines = "; ".join(_company_line(c) for c in COMPANIES)
    return f"""You tag news headlines for the AI Sentiment Index, which tracks how major outlets cover AI. Every headline (with optional summary) you see is already known to be about AI. Return three fields.

topics — the slug from the list below where a reader browsing by subject would look for this story. Add a second slug only when the story has two subjects of about equal weight (a copyright lawsuit is courts and creative; a state moratorium on data centers is policy and infrastructure), main one first. Do not add a second for a side detail, a possible consequence, or the kind of company involved; when unsure, give one. Use "other", alone, only when nothing fits.

{topic_lines}

Where two topics compete:
- A lawsuit or ruling is courts; add a second topic for what the case is about (creative, harms, ...).
- A government making rules for AI, or investigating an AI company, is policy. A government or company using AI is adoption; military and intelligence use is geopolitics.
- A dispute between a government and an AI company is geopolitics when it has a military, intelligence or foreign-government angle; add policy only when a law or rule is at stake.
- Export controls and country-versus-country competition are geopolitics; add infrastructure only when the story is about the chip business itself.
- A funding round, valuation, revenue figure, earnings report, IPO or share-price move is markets, whatever the company makes. Add infrastructure only when the story is about the build-out itself.
- Industry is AI companies' strategy, people, partnerships and business model. An acquisition is industry; add markets when its price or financing is the news.
- A company outside the AI industry hiring for AI, reorganising around it or putting it to work is adoption, not industry.
- A new product or feature is products even when the story is mostly a company announcement; industry is for what happens inside and between companies (people, deals, strategy).
- Robots, drones and self-driving vehicles are robotics, not science, even in research stories; military drones and autonomous weapons are geopolitics.
- Harmful output from a deployed AI reaching users or the public (a chatbot giving dangerous advice or spouting slurs, a deepfake, a scam) is harms; lab findings, a model's dangerous capabilities or behaviour in testing, and warnings about where AI is heading are safety; hacking, data collection and surveillance are security-privacy.
- A newsletter, podcast or roundup takes the topic of its main AI item.

companies — every company from this list that is a main subject of the story: the company itself, its products (in brackets) or its executives acting for it. Leave out passing mentions: companies named only for comparison or background, in a photo caption, or as the maker of a model or chip inside someone else's product. Leave out the outlet that published the story. Empty list if none.

{company_lines}.

other_companies — up to three other companies or AI labs that are a main subject and are not on the list above, by the short name they are commonly known by ("Thinking Machines Lab", "Waymo"). Companies only: no governments, agencies, universities, people or news outlets. Empty list if none.

Use only what the title and summary say."""


TAG_PROMPT = build_prompt()

# Property order is the order the model writes them in. Enums make an
# off-list topic or company impossible at the API; normalize_tags() repeats
# the check so batch results and any future model are held to the same lists.
TAG_OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "topics": {"type": "array", "items": {"type": "string", "enum": TOPIC_SLUGS}},
        "companies": {"type": "array", "items": {"type": "string", "enum": COMPANY_NAMES}},
        "other_companies": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["topics", "companies", "other_companies"],
    "additionalProperties": False,
}


def text_for(row: dict) -> str:
    return f"{row['title']}. {row['summary']}" if row.get("summary") else row["title"]


def tag_request(text: str, model: str = TAG_MODEL, cache_ttl: Optional[str] = None,
                cache: bool = True, effort: str = TAG_EFFORT) -> dict:
    """Request body for tagging one headline; the direct and batch paths share
    it. The system prompt (topic and company lists) is identical on every call
    and marked cacheable; per-headline text stays in the user message."""
    system = {"type": "text", "text": TAG_PROMPT}
    if cache:
        system["cache_control"] = {"type": "ephemeral"}
        if cache_ttl:
            system["cache_control"]["ttl"] = cache_ttl
    return {
        "model": model,
        "max_tokens": TAG_MAX_TOKENS,
        "system": [system],
        "messages": [{"role": "user", "content": html.unescape(text)}],
        "output_config": {
            "effort": effort,
            "format": {"type": "json_schema", "schema": TAG_OUTPUT_SCHEMA},
        },
    }


def parse_tag_message(msg) -> Optional[dict]:
    """Normalized tags from a finished response, or None if the model stopped
    early (a safety refusal or max_tokens) or the answer was unusable."""
    if msg.stop_reason != "end_turn":
        return None
    text = next((b.text for b in msg.content if b.type == "text"), None)
    if text is None:
        return None
    try:
        return normalize_tags(json.loads(text))
    except ValueError:
        return None


def tag_one(client, text: str, model: str, on_response=None,
            effort: str = TAG_EFFORT) -> Optional[dict]:
    """Tag one headline. Returns normalized tags plus "model" (whichever model
    actually answered), or None on failure. A refusal from `model` is retried
    once on the other model."""
    import anthropic

    try:
        for m in (model, TAG_FALLBACK.get(model)):
            if m is None:
                break
            resp = client.messages.create(**tag_request(text, m, effort=effort))
            if on_response:
                on_response(resp)
            tags = parse_tag_message(resp)
            if tags is not None:
                return {**tags, "model": m}
            print(f"  {m} stopped early or gave an unusable answer ({resp.stop_reason})")
            if resp.stop_reason != "refusal":
                break
        return None
    except anthropic.APIError as e:
        print(f"  Claude tagging error: {e}")
        return None


class Spend:
    """Running token and dollar totals per (model, batch?)."""

    FIELDS = ("input_tokens", "cache_read_input_tokens",
              "cache_creation_input_tokens", "output_tokens")

    def __init__(self):
        self._lock = threading.Lock()
        self._tokens: Counter = Counter()
        self.usd = 0.0

    @staticmethod
    def cost(model: str, usage, batch: bool = False, long_cache: bool = False) -> float:
        price = next((p for name, p in PRICES.items() if model.startswith(name)), None)
        if price is None:
            return 0.0
        get = lambda f: getattr(usage, f, 0) or 0  # noqa: E731
        write = 2.0 if (batch or long_cache) else 1.25
        return (
            (get("input_tokens") + write * get("cache_creation_input_tokens")) * price[0]
            + get("cache_read_input_tokens") * price[2]
            + get("output_tokens") * price[1]
        ) / 1e6 * (0.5 if batch else 1.0)

    def add(self, msg, batch: bool = False, long_cache: bool = False):
        with self._lock:
            self._tokens[(msg.model, batch, "calls")] += 1
            for field in self.FIELDS:
                self._tokens[(msg.model, batch, field)] += getattr(msg.usage, field, 0) or 0
            self.usd += self.cost(msg.model, msg.usage, batch, long_cache)

    def report(self):
        for model, batch in sorted({(m, b) for m, b, _ in self._tokens}):
            t = {f: self._tokens[(model, batch, f)] for f in (*self.FIELDS, "calls")}
            print(f"  {model}{' (batch)' if batch else ''}: {t['calls']} calls, "
                  f"{t['input_tokens']:,} input + {t['cache_read_input_tokens']:,} cached + "
                  f"{t['cache_creation_input_tokens']:,} cache-write, "
                  f"{t['output_tokens']:,} output tokens")
        calls = sum(v for (_, _, f), v in self._tokens.items() if f == "calls")
        if calls:
            print(f"  spend ≈ ${self.usd:.4f} (${self.usd / calls:.6f} per call)")


# ---------------------------------------------------------------------------
# Rows
# ---------------------------------------------------------------------------


def get_reader():
    """Client for dry runs. The anon key can only read (RLS has no write
    policy), so a dry run cannot write even by mistake."""
    url, key = os.getenv("NEXT_PUBLIC_SUPABASE_URL"), os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    if url and key:
        from supabase import create_client
        return create_client(url, key)
    return get_supabase()


def missing_tag_columns(sb) -> Optional[Exception]:
    """None when migration 009's columns exist, else the error from asking."""
    try:
        sb.table("headlines").select(",".join(TAG_COLUMNS)).limit(1).execute()
        return None
    except Exception as e:
        return e


def load_rows(sb, since: Optional[str], force: bool, tagged_columns: bool) -> list[dict]:
    """On-topic rows from active outlets; only untagged ones unless force."""
    columns = "id,title,summary,source,date,about_ai"
    if tagged_columns:
        columns += "," + ",".join(TAG_COLUMNS)
    rows: list[dict] = []
    while True:
        q = sb.table("headlines").select(columns)
        # PostgREST's neq drops NULLs; NULL about_ai (unjudged) counts as on-topic.
        q = q.or_("about_ai.is.null,about_ai.eq.true")
        if tagged_columns and not force:
            q = q.is_("topics", "null")
        if since:
            q = q.gte("date", since)
        page = q.order("id").range(len(rows), len(rows) + PAGE - 1).execute().data or []
        rows.extend(page)
        if len(page) < PAGE:
            break
    return [r for r in rows if r["source"] in RSS_FEEDS]


def load_export(path: Path, since: Optional[str]) -> list[dict]:
    """The same selection from the committed export (pilots; no database)."""
    csv.field_size_limit(10 ** 9)
    rows = []
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            if r["about_ai"] == "False" or r["source"] not in RSS_FEEDS:
                continue
            if since and r["date"] < since:
                continue
            rows.append({"id": int(r["id"]), "title": r["title"], "summary": r["summary"] or None,
                         "source": r["source"], "date": r["date"]})
    return sorted(rows, key=lambda r: r["id"])


def stratified_sample(rows: list[dict], n: int, seed: int) -> list[dict]:
    """n rows spread over (month, outlet) cells: one row from each cell in a
    shuffled order, then a second from each, and so on. Balanced across months
    and outlets rather than headline-weighted. Deterministic for a seed."""
    rng = random.Random(seed)
    cells: dict = defaultdict(list)
    for r in sorted(rows, key=lambda r: r["id"]):
        cells[(r["date"][:7], r["source"])].append(r)
    keys = sorted(cells)
    rng.shuffle(keys)
    for k in keys:
        rng.shuffle(cells[k])
    picked: list[dict] = []
    depth = 0
    while len(picked) < n and any(len(cells[k]) > depth for k in keys):
        for k in keys:
            if len(cells[k]) > depth:
                picked.append(cells[k][depth])
                if len(picked) == n:
                    break
        depth += 1
    return sorted(picked, key=lambda r: r["id"])


def write_backup(rows: list[dict]) -> Path:
    path = ROOT / f"tag-backup-{datetime.now():%Y%m%d-%H%M%S}.csv"
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", *TAG_COLUMNS])
        for r in rows:
            w.writerow([r["id"], *(json.dumps(r.get(c)) for c in TAG_COLUMNS)])
    return path


# ---------------------------------------------------------------------------
# Batches (same resumable pattern as rescore.py)
# ---------------------------------------------------------------------------


def batch_signature(args, model: str) -> dict:
    """What a set of submitted batches was for. Resuming them under a different
    command, model, prompt or topic list would misapply (or discard) paid results."""
    template = json.dumps(tag_request("", model, cache_ttl="1h", effort=args.effort),
                          sort_keys=True)
    return {
        "request": hashlib.sha256(template.encode()).hexdigest()[:16],
        "force": args.force, "since": args.since, "limit": args.limit,
        "sample": args.sample, "seed": args.seed if args.sample else None,
        "from-export": bool(args.from_export), "apply": args.apply,
    }


def check_batch_state(signature: dict):
    if not BATCH_STATE.exists():
        return
    state = json.loads(BATCH_STATE.read_text())
    if state.get("signature") != signature:
        was = state.get("signature") or {}
        flags = " ".join(
            f"--{k}" if v is True else f"--{k} {v}"
            for k, v in was.items() if k != "request" and v not in (None, False)
        )
        raise SystemExit(
            f"{BATCH_STATE.name} holds {len(state.get('batch_ids', []))} submitted batch(es) "
            f"({', '.join(state.get('batch_ids', []))}) from a different command, model or "
            f"topic list (flags then: --batch {flags}). Rerun that command to use their "
            "results, or delete the file to abandon them."
        )


def run_batches(claude, rows: list[dict], model: str, effort: str, spend: Spend,
                signature: dict) -> dict:
    """Tag rows through the Batches API. Returns {row id: result}; a result is
    what tag_one returns. Rows whose request errored, expired or was canceled
    are left out, to be resubmitted by the next run."""
    by_id = {r["id"]: r for r in rows}
    if BATCH_STATE.exists():
        batch_ids = json.loads(BATCH_STATE.read_text())["batch_ids"]
        print(f"Resuming {len(batch_ids)} submitted batch(es): {', '.join(batch_ids)}")
    else:
        # Batch requests run concurrently, so cache hits between them are
        # best-effort. Writing the shared prompt to the 1-hour cache first
        # gives them something to hit. If it does not cache, stop (as
        # rescore.py does): uncached, a full pass costs several times the
        # estimate printed above.
        warm = claude.messages.create(
            **tag_request(text_for(rows[0]), model, cache_ttl="1h", effort=effort))
        spend.add(warm, long_cache=True)
        cached = bool((warm.usage.cache_creation_input_tokens or 0)
                      + (warm.usage.cache_read_input_tokens or 0))
        if not cached:
            raise SystemExit("The tagging prompt did not cache; not submitting batches. "
                             "Uncached, the pass would cost several times the estimate.")
        batch_ids = []
        for i in range(0, len(rows), BATCH_CHUNK):
            chunk = rows[i: i + BATCH_CHUNK]
            try:
                # No SDK retries: a retried submit whose first attempt actually
                # landed would start a second, unrecorded, billed batch.
                batch = claude.with_options(max_retries=0).messages.batches.create(requests=[
                    {"custom_id": f"h-{r['id']}",
                     "params": tag_request(text_for(r), model, cache_ttl="1h", cache=cached,
                                           effort=effort)}
                    for r in chunk
                ])
            except BaseException:
                print("Batch submit was not confirmed. If the API accepted it anyway it will "
                      "still run and be billed — check the Console's Batches page and cancel "
                      "any batch not listed above before rerunning.")
                raise
            batch_ids.append(batch.id)
            # Saved after every submit: a crash must not orphan a paid batch.
            BATCH_STATE.write_text(json.dumps({"signature": signature, "batch_ids": batch_ids}))
            print(f"  submitted {batch.id} ({len(chunk)} requests)", flush=True)

    while True:
        batches = [claude.messages.batches.retrieve(b) for b in batch_ids]
        if all(b.processing_status == "ended" for b in batches):
            break
        done = sum(b.request_counts.succeeded + b.request_counts.errored for b in batches)
        waiting = sum(b.request_counts.processing for b in batches)
        print(f"  waiting on batches: {done} done, {waiting} processing", flush=True)
        time.sleep(BATCH_POLL_SECONDS)

    results: dict = {}
    retry: list[int] = []
    unfinished: Counter = Counter()
    for batch_id in batch_ids:
        for item in claude.messages.batches.results(batch_id):
            row_id = int(item.custom_id[2:])
            if row_id not in by_id:
                continue  # written by an earlier, interrupted run
            if item.result.type != "succeeded":
                unfinished[item.result.type] += 1  # not billed; resubmitted next run
                continue
            spend.add(item.result.message, batch=True)
            tags = parse_tag_message(item.result.message)
            if tags is not None:
                results[row_id] = {**tags, "model": model}
            else:
                retry.append(row_id)
    if unfinished:
        print("  batch requests that did not run: "
              + ", ".join(f"{n} {kind}" for kind, n in unfinished.items()))
    # The model ran but declined or was cut off: tag these directly, which
    # also brings in the other model for refusals.
    if retry:
        print(f"  {len(retry)} request(s) declined or cut off in the batch; tagging them directly")
        for row_id in retry:
            result = tag_one(claude, text_for(by_id[row_id]), model, spend.add, effort)
            if result is not None:
                results[row_id] = result
    return results


# ---------------------------------------------------------------------------
# Pilot comparison
# ---------------------------------------------------------------------------


def compare(path_a: str, path_b: str):
    """Agreement between two --out files (two runs, or two models)."""
    def load(path):
        with open(path) as f:
            return {r["id"]: r for r in map(json.loads, f)}

    a, b = load(path_a), load(path_b)
    ids = sorted(set(a) & set(b))
    if not ids:
        raise SystemExit("The two files share no rows.")

    def covered(rows):
        return sum(rows[i]["topics"] != ["other"] for i in ids) / len(ids)

    same_set = sum(set(a[i]["topics"]) == set(b[i]["topics"]) for i in ids)
    same_main = sum(a[i]["topics"][0] == b[i]["topics"][0] for i in ids)
    overlap = sum(bool(set(a[i]["topics"]) & set(b[i]["topics"])) for i in ids)
    same_co = sum(set(a[i]["companies"]) == set(b[i]["companies"]) for i in ids)
    print(f"{len(ids)} rows in both files")
    print(f"  with a real topic (not 'other'):  A {covered(a):.1%}   B {covered(b):.1%}")
    print(f"  same topic set:                   {same_set / len(ids):.1%}")
    print(f"  same main topic:                  {same_main / len(ids):.1%}")
    print(f"  at least one topic in common:     {overlap / len(ids):.1%}")
    print(f"  same fixed-list company set:      {same_co / len(ids):.1%}")
    differ = [i for i in ids if set(a[i]["topics"]) != set(b[i]["topics"])]
    for i in differ[:15]:
        print(f"  #{i} {a[i]['title'][:70]}\n      A {a[i]['topics']}  B {b[i]['topics']}")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def mostly_failed(done: int, failed: int) -> bool:
    """True when a run that had rows to tag tagged no more than it failed: a
    revoked key, spent credit or a schema change, not one odd headline."""
    return failed > 0 and failed >= done


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true",
                        help="write tags (default: dry run on a small sample)")
    parser.add_argument("--force", action="store_true",
                        help="retag rows that already have tags (after changing the topic "
                             "list or model); best with --batch")
    parser.add_argument("--batch", action="store_true",
                        help="use the Batches API: half price, results within ~1h")
    parser.add_argument("--model", default=TAG_MODEL, choices=sorted(TAG_FALLBACK),
                        help=f"tagging model (default {TAG_MODEL})")
    parser.add_argument("--effort", default=TAG_EFFORT, choices=["low", "medium", "high"],
                        help=f"effort level (default {TAG_EFFORT})")
    parser.add_argument("--since", help="only rows with date >= YYYY-MM-DD")
    parser.add_argument("--limit", type=int, default=None,
                        help=f"max rows, lowest ids first (dry-run default: {DRY_RUN_SAMPLE})")
    parser.add_argument("--sample", type=int, default=None,
                        help="tag N rows spread across months and outlets instead")
    parser.add_argument("--seed", type=int, default=20261202, help="seed for --sample")
    parser.add_argument("--from-export", nargs="?", const=str(EXPORT_CSV), default=None,
                        metavar="CSV", help="read rows from the committed export instead of "
                                            "the database (dry run only)")
    parser.add_argument("--out", help="also write the results to this JSONL file")
    parser.add_argument("--budget", type=float, default=None,
                        help="stop if the estimate or the running spend exceeds this many dollars")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--compare", nargs=2, metavar=("A", "B"),
                        help="print agreement between two --out files and exit")
    args = parser.parse_args()

    if args.compare:
        compare(*args.compare)
        return
    if args.apply and (args.from_export or args.sample):
        raise SystemExit("--apply tags the database's untagged rows; it cannot be combined "
                         "with --from-export or --sample.")

    claude = _get_claude_client()
    if claude is None:
        raise SystemExit("ANTHROPIC_API_KEY (and the anthropic package) are required to tag.")
    model = args.model
    signature = batch_signature(args, model)
    if args.batch:
        check_batch_state(signature)

    sb = None
    if args.from_export:
        rows = load_export(Path(args.from_export), args.since)
    else:
        sb = get_supabase() if args.apply else get_reader()
        missing = missing_tag_columns(sb)
        if args.apply and missing:
            # Fail before paying for anything if the columns the results go in are missing.
            raise SystemExit("The tag columns are missing — run scripts/migrations/"
                             f"009_topics.sql in the Supabase SQL editor first. ({missing})")
        if missing:
            print("Migration 009 is not applied: treating every on-topic row as untagged.")
        rows = load_rows(sb, args.since, args.force, not missing)

    if args.sample:
        rows = stratified_sample(rows, args.sample, args.seed)
    limit = args.limit if args.limit else (None if (args.apply or args.sample) else DRY_RUN_SAMPLE)
    if limit:
        rows = rows[:limit]
    if not rows:
        print("Nothing to tag.")
        if args.batch and BATCH_STATE.exists():
            BATCH_STATE.unlink()  # same command, and every result is written
        return

    estimate = len(rows) * EST_USD_PER_HEADLINE.get(model, 0) * (0.5 if args.batch else 1.0)
    mode = "" if args.apply else " (dry run, nothing is written)"
    print(f"Tagging {len(rows)} row(s) with {model} ({args.effort} effort)"
          f"{' via batch' if args.batch else ''}{mode}")
    print(f"Estimated spend: about ${estimate:.2f}")
    if args.budget is not None and estimate > args.budget:
        raise SystemExit(f"That is over --budget ${args.budget:.2f}; not starting.")

    if args.apply and args.force:
        tagged = [r for r in rows if r.get("topics") is not None]
        if tagged:
            print(f"Previous tags of {len(tagged)} row(s) saved to {write_backup(tagged).name}")

    spend = Spend()
    batch_results = (run_batches(claude, rows, model, args.effort, spend, signature)
                     if args.batch else None)
    if batch_results is not None and len(batch_results) < len(rows):
        print(f"{len(rows) - len(batch_results)} row(s) have no batch result (request errored, "
              "expired or was canceled, or the row was not in the resumed batches); "
              "run again to submit them")
        rows = [r for r in rows if r["id"] in batch_results]

    write_failed: list[int] = []
    over_budget = threading.Event()

    def work(row):
        if batch_results is not None:
            result = batch_results.get(row["id"])
        else:
            if args.budget is not None and spend.usd >= args.budget:
                over_budget.set()
                return None
            result = tag_one(claude, text_for(row), model, spend.add, args.effort)
        if result is None:
            return None
        if args.apply:
            update = row_update(result)
            # Long concurrent runs occasionally see a dropped connection from
            # Supabase; retry, then count the row as failed (a rerun picks it up).
            for attempt in range(4):
                try:
                    sb.table("headlines").update(update).eq("id", row["id"]).execute()
                    break
                except Exception as e:
                    if attempt == 3:
                        print(f"  write failed for #{row['id']}: {e}")
                        write_failed.append(row["id"])
                        return None
                    time.sleep(2 ** attempt)
        return result

    done = failed = fell_back = 0
    topic_counts: Counter = Counter()
    company_counts: Counter = Counter()
    other_counts: Counter = Counter()
    verbose = not args.apply and len(rows) <= 50
    out = open(args.out, "w") if args.out else None
    try:
        with ThreadPoolExecutor(args.workers) as pool:
            def results():
                if batch_results is None:
                    # The first call goes alone so it writes the prompt cache;
                    # started together, every worker would pay for its own write.
                    yield work(rows[0])
                    yield from pool.map(work, rows[1:])
                else:
                    yield from pool.map(work, rows)

            for row, result in zip(rows, results()):
                if result is None:
                    failed += 1
                    continue
                done += 1
                fell_back += result["model"] != model
                topic_counts.update(result["topics"])
                company_counts.update(result["companies"])
                other_counts.update(result["companies_other"])
                if out:
                    out.write(json.dumps({
                        "id": row["id"], "date": row["date"], "source": row["source"],
                        "title": row["title"], "topics": result["topics"],
                        "companies": result["companies"],
                        "companies_other": result["companies_other"],
                        "model": result["model"]}) + "\n")
                if verbose:
                    names = result["companies"] + [f"~{n}" for n in result["companies_other"]]
                    print(f"  #{row['id']} {row['date']}  {', '.join(result['topics']):28s} "
                          f"{row['title'][:64]}" + (f"  [{', '.join(names)}]" if names else ""))
                elif args.apply and done % 500 == 0:
                    print(f"  {done}/{len(rows)} tagged", flush=True)
    finally:
        if out:
            out.close()

    print(f"{done} tagged, {failed} failed or skipped (left as-is)")
    if over_budget.is_set():
        print(f"Stopped calling the API at --budget ${args.budget:.2f}.")
    if fell_back:
        print(f"{fell_back} tagged by the other model after {model} declined")
    if done:
        covered = done - topic_counts["other"]
        print(f"With a real topic (not 'other'): {covered}/{done} ({covered / done:.1%})")
        print("Topics: " + ", ".join(f"{t} {n}" for t, n in topic_counts.most_common()))
        if company_counts:
            print("Companies: " + ", ".join(f"{c} {n}" for c, n in company_counts.most_common(12)))
        if other_counts:
            print("Other companies (free text): "
                  + ", ".join(f"{c} {n}" for c, n in other_counts.most_common(12)))
    spend.report()
    if not args.apply:
        print("Dry run complete — nothing was written.")

    if args.batch and BATCH_STATE.exists():
        if write_failed:
            print(f"{len(write_failed)} write(s) failed; run the same command again to retry "
                  "them from the saved batch results (no new API cost)")
        else:
            BATCH_STATE.unlink()

    # Exit nonzero so the ingest workflow's tag step reports a failure (it opens
    # a tagging-failure issue; the ingest run itself still passes).
    if args.apply and mostly_failed(done, failed):
        raise SystemExit(f"Tagging failed for {failed} of {done + failed} row(s); "
                         "check the API key, credit and the tag columns.")


if __name__ == "__main__":
    main()
