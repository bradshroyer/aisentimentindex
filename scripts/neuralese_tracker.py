#!/usr/bin/env python3
"""Build the data behind /neuralese: term counts and the list of headlines
about "reasoning transparency" (the definition is DEFINITION below).

Reads an export file from disk (data/export/headlines.json by default) and
two files in data/neuralese/. No database access.

    labels.json    the decision cache: one entry per judged headline.
                   Normal runs only add entries.
    tracker.json   what the page imports; rebuilt from the export + labels.

What a run does:
  1. through = the earliest of the export's latest date, the day before the
     export's newest ingest timestamp, and the day before --today: a day that
     was in progress when the export was taken is never counted, whenever
     the script runs.
  2. Counts the literal terms (TERMS) over title + summary.
  3. Picks candidates: topics overlap {safety, science}, or a keyword rule.
  4. Labels candidates that have no label, of any date (a late ingest, a
     rescore or a retag can add one to a period already covered): one Claude
     call each (skipped with --no-model). A headline that uses the word
     "neuralese" is in without a call.
  5. Rebuilds tracker.json from the labelled matches.

Dry run by default: prints what would change and writes nothing (it still
makes the model calls, for at most 20 rows, unless --no-model).

    python3 scripts/neuralese_tracker.py --no-model            # what would change, no calls
    python3 scripts/neuralese_tracker.py --apply --limit 200 --budget 1.00   # by hand
    python3 scripts/neuralese_tracker.py --eval --budget 1.00  # model vs the review labels

The weekly workflow adds --max-seconds 180, so a slow or failing API cannot
carry the run past the step's timeout before anything is written.

To override a decision, edit labels.json by hand: set the entry's "by" to
"hand", "match", "branch" when it matches, and a "reason". A "hand" entry is
never rejudged, and wins over the forced inclusion on the word "neuralese".
The file is checked before any model call (label_problem); a run refuses an
entry it cannot use.

Exits nonzero under --apply when most model calls fail or none can be made,
so the export workflow's step opens a neuralese-tracker issue; the files are
still written with whatever was labelled (calls stop at --budget and
--max-seconds, and an unexpected error loses only its own row).

Tests: python3 -m unittest scripts/test_neuralese_tracker.py
"""

import argparse
import html
import json
import random
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
EXPORT_JSON = ROOT / "data" / "export" / "headlines.json"
SOURCES_PATH = ROOT / "data" / "sources.json"
DATA_DIR = ROOT / "data" / "neuralese"
LABELS_PATH = DATA_DIR / "labels.json"
TRACKER_PATH = DATA_DIR / "tracker.json"

TRACKER_VERSION = 1

# ---------------------------------------------------------------------------
# The definition. Single source for the model prompt and for the copy of it
# in tracker.json that the page prints. Changing the wording changes what is
# tracked: bump DEFINITION_VERSION and re-check the labels (--eval).
# ---------------------------------------------------------------------------

DEFINITION_VERSION = 1
DEFINITION = {
    "name": "reasoning transparency",
    "subject": "how readable AI models' reasoning or communication is to people",
    "branches": [
        {"branch": "a", "label": "Reasoning visibility",
         "text": "whether a model's step-by-step reasoning (chain of thought) is written out, "
                 "shown, hidden, summarised, faithful to what the model actually did, or monitored"},
        {"branch": "b", "label": "Reading the internals",
         "text": "research or tools that read or explain what happens inside a model "
                 "(interpretability), a model's reports about its own internal states "
                 "(introspection), or techniques built to make a model report what it actually "
                 "did and why (e.g. \"confessions\")"},
        {"branch": "c", "label": "Unreadable reasoning or communication",
         "text": "models reasoning in internal vectors or looped layers instead of written steps "
                 "(latent reasoning, \"neuralese\", recurrent depth), or models communicating "
                 "with each other in codes, dialects or signals people cannot read or are not "
                 "meant to read"},
    ],
    "out": [
        "it is about model misbehaviour (deception, scheming, blackmail, sabotage, rogue agents, "
        "evaluation awareness) and does not turn on reading the model's reasoning or internals",
        "it is a product or model launch that only mentions a \"reasoning model\" or a "
        "\"thinking\" mode without the visibility of that reasoning being the point",
        "it is general AI-safety policy, regulation or a company code of conduct where reasoning "
        "transparency is not the headline subject (in only if the headline or summary itself "
        "makes it the subject)",
        "it is about transparency of training data, companies, or labelling AI-generated content",
        "it is about decoding human brains or thoughts",
        "AI is only incidental",
    ],
    "roundups": "A newsletter round-up (e.g. MIT Technology Review's \"The Download: …\") that "
                "repeats a story that is in is listed on the page but left out of the counts.",
}
BRANCH_KEYS = [b["branch"] for b in DEFINITION["branches"]]

# ---------------------------------------------------------------------------
# Literal terms, counted over title + summary of on-topic headlines.
# ---------------------------------------------------------------------------

TERMS = [
    {"key": "neuralese", "label": "neuralese", "pattern": r"\bneuralese\b"},
    {"key": "chain_of_thought", "label": "chain of thought", "pattern": r"chain[- ]of[- ]thought"},
    {"key": "looped_layers", "label": "looped layers",
     "pattern": r"recurrent[- ]depth|opaque recurrence|loop(?:ed)? transformer|looped layers?"},
    {"key": "latent_reasoning", "label": "latent reasoning",
     "pattern": r"latent (?:space )?reasoning|continuous thought"},
]
TERM_RES = {t["key"]: re.compile(t["pattern"], re.I) for t in TERMS}
FORCED_TERM = "neuralese"   # a headline using this word is always in ...
FORCED_BRANCH = "c"         # ... under this branch, labelled by "term"

# ---------------------------------------------------------------------------
# Candidates: the rows worth a judgment. The two regexes are the ones the
# 2026-12-10 review used to build its pool (2,242 rows); they run over title +
# summary + rationale. Wide on purpose: precision comes from the judgment.
# ---------------------------------------------------------------------------

CANDIDATE_TOPICS = {"safety", "science"}
CANDIDATE_K1 = re.compile(
    r"chain[- ]of[- ]thought|reasoning traces?|interpretab\w+|mechanistic"
    r"|hid(?:e|es|ing|den) (?:\w+ ){0,3}\W?(?:reasoning|thoughts|motives)"
    r"|inner (?:thoughts|workings)|thought process|show its thinking|introspect\w*"
    r"|black box(?:es)? of ai|llms are black boxes|how ai really works|inside an llm"
    r"|gibberlink|without using words|dialects?\b.{0,80}\b(?:monitor|oversight)"
    r"|(?:llm|models?|ai) (?:\w+ ){0,3}confess|confess\w* (?:when|to bad)"
    r"|(?:know|aware|think)\w* (?:\w+\W+){0,4}(?:being tested|testing me)"
    r"|thinks?\W? in chinese|(?:nobody|no one) (?:really |fully )?(?:knows|understands) (?:how|why)"
    r"|monitor\w* (?:\w+ ){0,3}(?:reasoning|how models)|notes to successors"
    r"|race\W? to understand ai", re.I)
CANDIDATE_EXTRA = re.compile(
    r"\bneuralese\b|recurrent[- ]depth|opaque recurrence|loop(?:ed)? transformer|looped layers?"
    r"|latent (?:space )?(?:reasoning|thought)|continuous thought|monitorab\w+|steganograph\w+"
    r"|own language|secret language|invented? (?:a |their )?(?:own |new )?language"
    r"|talk(?:ing)? to each other|reasoning model|black box|opaque|unreadable|inscrutable"
    r"|thinking out loud|shows? (?:its|their) (?:work|thinking|reasoning)|hidden reasoning"
    r"|scratchpad|alien mind|code of conduct"
    r"|read (?:its|their|the model's|ai's) (?:mind|thoughts|reasoning)|mind[- ]read"
    r"|what (?:ai|models?|chatbots?) (?:are |is )?(?:really )?thinking", re.I)

# Same thresholds as the rest of the site: aggregate_daily() in
# scripts/fetch_and_build.py (score > 0.05 positive, < -0.05 negative) and
# NEUTRAL_BAND in lib/format.ts.
NEUTRAL_BAND = 0.05

# ---------------------------------------------------------------------------
# The model call. Same request pattern as scripts/tag_topics.py: Opus 5.5 at
# low effort, structured output, the fixed prompt as a cacheable system block,
# the headline in the user message, the other model on a refusal.
# ---------------------------------------------------------------------------

JUDGE_MODEL = "claude-opus-5-5"
JUDGE_FALLBACK = {"claude-opus-5-5": "claude-haiku-5-5", "claude-haiku-5-5": "claude-opus-5-5"}
JUDGE_EFFORT = "low"
JUDGE_MAX_TOKENS = 2048  # thinking counts toward this
REASON_MAX_CHARS = 300
DRY_RUN_SAMPLE = 20
# $ per call on direct calls at low effort; only for the estimate printed
# before a run. Measured on a 5-row smoke test on 2026-12-10: $0.0033 a call
# including the one cache write (the 1,118-token prompt was read from cache
# on the other four; ~125 input and ~75 output tokens a headline). A longer
# run averages nearer $0.0025.
EST_USD_PER_CALL = 0.0035


def build_prompt() -> str:
    d = DEFINITION
    branches = "\n".join(f" ({b['branch']}) {b['label'].lower()}: {b['text']};" for b in d["branches"])
    branches = branches[:-1] + "."
    out = "; ".join(d["out"][:-1]) + "; or " + d["out"][-1]
    return f"""You judge news headlines for the AI Sentiment Index, which tracks how major outlets cover AI. One tracker on the site lists the coverage of "{d['name']}". For each headline (title, with optional summary and a one-sentence rationale written when the story was scored) decide whether it belongs in that list.

A story is IN when its MAIN subject is {d['subject']}. Three branches:
{branches}

A story is OUT when: {out}.

Round-ups: {d['roundups']} Mark those roundup = true.

Judge only from the title, summary and rationale given. Do not use outside knowledge of the article.

Return four fields:
match — true when the story is IN, false when it is OUT.
branch — "a", "b" or "c" for the branch that fits best when match is true; "none" when match is false.
roundup — true only when match is true and the item is a newsletter round-up repeating a story that is IN; otherwise false.
reason — one plain sentence, 25 words at most, saying what the story is about and why that puts it in or out."""


JUDGE_PROMPT = build_prompt()

# Property order is the order the model writes them in.
JUDGE_OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "match": {"type": "boolean"},
        "branch": {"type": "string", "enum": [*BRANCH_KEYS, "none"]},
        "roundup": {"type": "boolean"},
        "reason": {"type": "string"},
    },
    "required": ["match", "branch", "roundup", "reason"],
    "additionalProperties": False,
}


def text_for(row: dict) -> str:
    """What the model reads for one headline: title, summary, rationale."""
    parts = [f"Title: {row['title']}"]
    if row.get("summary"):
        parts.append(f"Summary: {row['summary']}")
    if row.get("rationale"):
        parts.append(f"Rationale: {row['rationale']}")
    return "\n".join(parts)


def judge_request(text: str, model: str = JUDGE_MODEL, cache_ttl: Optional[str] = None,
                  effort: str = JUDGE_EFFORT) -> dict:
    """Request body for judging one headline. The system prompt (the
    definition) is identical on every call and marked cacheable; per-headline
    text stays in the user message."""
    cache = {"type": "ephemeral"}
    if cache_ttl:
        cache["ttl"] = cache_ttl
    return {
        "model": model,
        "max_tokens": JUDGE_MAX_TOKENS,
        "system": [{"type": "text", "text": JUDGE_PROMPT, "cache_control": cache}],
        "messages": [{"role": "user", "content": html.unescape(text)}],
        "output_config": {
            "effort": effort,
            "format": {"type": "json_schema", "schema": JUDGE_OUTPUT_SCHEMA},
        },
    }


def normalize_judgment(parsed) -> Optional[dict]:
    """{match, branch, roundup, reason} from a model answer, or None when it
    is unusable (so the row stays unlabelled and the next run retries it).
    A match must name a branch; a rejection never carries one."""
    if not isinstance(parsed, dict) or not isinstance(parsed.get("match"), bool):
        return None
    match = parsed["match"]
    branch = str(parsed.get("branch") or "none").strip().lower()
    if match and branch not in BRANCH_KEYS:
        return None
    reason = " ".join(html.unescape(str(parsed.get("reason") or "")).split())[:REASON_MAX_CHARS]
    return {
        "match": match,
        "branch": branch if match else None,
        "roundup": bool(match and parsed.get("roundup") is True),
        "reason": reason or None,
    }


def parse_judge_message(msg) -> Optional[dict]:
    """A normalized judgment from a finished response, or None if the model
    stopped early (a safety refusal or max_tokens) or the answer was unusable."""
    if msg.stop_reason != "end_turn":
        return None
    text = next((b.text for b in msg.content if b.type == "text"), None)
    if text is None:
        return None
    try:
        return normalize_judgment(json.loads(text))
    except ValueError:
        return None


def judge_one(client, row: dict, model: str = JUDGE_MODEL, on_response=None,
              effort: str = JUDGE_EFFORT) -> Optional[dict]:
    """Judge one headline. Returns the judgment plus "model" (whichever model
    answered), or None on failure. A refusal from `model` is retried once on
    the other model."""
    import anthropic

    try:
        for m in (model, JUDGE_FALLBACK.get(model)):
            if m is None:
                break
            resp = client.messages.create(**judge_request(text_for(row), m, effort=effort))
            if on_response:
                on_response(resp)
            result = parse_judge_message(resp)
            if result is not None:
                return {**result, "model": m}
            print(f"  {m} stopped early or gave an unusable answer ({resp.stop_reason})")
            if resp.stop_reason != "refusal":
                break
        return None
    except anthropic.APIError as e:
        print(f"  Claude error on #{row['id']}: {e}")
        return None


def mostly_failed(done: int, failed: int) -> bool:
    """True when a run that had rows to judge judged no more than it failed:
    a revoked key or spent credit, not one odd headline."""
    return failed > 0 and failed >= done


# ---------------------------------------------------------------------------
# Rows, terms, candidates
# ---------------------------------------------------------------------------


def load_export(path: Path) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        rows = json.load(f)
    if not isinstance(rows, list) or not rows:
        raise SystemExit(f"{path} holds no rows.")
    return rows


def compute_through(rows: list[dict], today: date) -> str:
    """The last day counted: the last day that was complete when the export
    was taken, and never the in-progress day (today) or later.

    The export carries no time of its own, so its newest `timestamp` (the
    ingest time, in UTC, of an RSS row) dates it: that day was still in
    progress when the export was taken. Capping at the day before it gives
    the same answer on the scheduled run and on a hand rerun days later
    against the same file. On the Sunday run that is Saturday, or Friday when
    no ingest landed between midnight and the export. An export without
    timestamps falls back to its latest date and the day before today."""
    caps = [max(r["date"] for r in rows), (today - timedelta(days=1)).isoformat()]
    taken = max(((r.get("timestamp") or "")[:10] for r in rows), default="")
    if taken:
        caps.append((date.fromisoformat(taken) - timedelta(days=1)).isoformat())
    return min(caps)


def on_topic_rows(rows: list[dict], through: str) -> list[dict]:
    """Rows the index counts, up to `through`. about_ai NULL (unjudged) counts
    as on-topic, as it does everywhere else. The export already leaves out
    retired outlets."""
    return [r for r in rows if r.get("about_ai") is not False and r["date"] <= through]


def export_has_topics(rows: list[dict]) -> bool:
    return any(r.get("topics") for r in rows)


def display_text(row: dict) -> str:
    """Title + summary, entities decoded: what a reader sees, and what the
    term counts and the forced inclusion run over."""
    return html.unescape(f"{row['title']} {row.get('summary') or ''}")


def terms_in(row: dict) -> list[str]:
    text = display_text(row)
    return [t["key"] for t in TERMS if TERM_RES[t["key"]].search(text)]


def count_terms(rows: list[dict]) -> list[dict]:
    out = []
    for t in TERMS:
        rx = TERM_RES[t["key"]]
        hits = sorted((r for r in rows if rx.search(display_text(r))),
                      key=lambda r: (r["date"], r["id"]))
        out.append({
            "key": t["key"], "label": t["label"], "pattern": t["pattern"],
            "matches": len(hits),
            "in_title": sum(1 for r in hits if rx.search(html.unescape(r["title"]))),
            "first": hits[0]["date"] if hits else None,
            "latest": hits[-1]["date"] if hits else None,
            "story_ids": [r["id"] for r in hits],
        })
    return out


def is_candidate(row: dict, use_topics: bool = True) -> bool:
    if use_topics and set(row.get("topics") or []) & CANDIDATE_TOPICS:
        return True
    text = f"{row['title']} {row.get('summary') or ''} {row.get('rationale') or ''}"
    return bool(CANDIDATE_K1.search(text) or CANDIDATE_EXTRA.search(text)
                or any(rx.search(text) for rx in TERM_RES.values()))


def is_roundup_title(title: str) -> bool:
    """MIT Technology Review's daily newsletter; only used for rows forced in
    by the word itself, where no model reads the item."""
    return html.unescape(title).strip().lower().startswith("the download:")


# ---------------------------------------------------------------------------
# Labels
# ---------------------------------------------------------------------------

LABEL_NOTE = (
    "Decision cache for scripts/neuralese_tracker.py: which headlines count as coverage of "
    "reasoning transparency (the definition, version 1, is in the script). "
    "The review of 2026-12-10 read every candidate row dated up to reviewed_through: a "
    "recall pass over the 2,242 candidates, split among 15 readers, then three independent "
    "judges and a majority vote on the 113 rows that pass shortlisted (done in an editing "
    "session with Claude Fable 5.2, not through the API). "
    "by \"review\": decided by that vote. "
    "by \"first-pass\": the 2,129 candidates the recall pass rejected; each was read by one "
    "reader and never voted on, so --eval does not sample them. "
    "A candidate with no entry has not been read and is pending, whatever its date. "
    "by a model id: judged by that model in a later run. "
    "by \"term\": the headline or summary uses the word neuralese, so it is in without a "
    "judgment. by \"hand\": a correction made by hand, by the owner or in the 2026-12-10 "
    "editing session, with its reason in the entry; never rejudged. To override any entry, "
    "edit it, set by to \"hand\" and give a reason. Runs only add entries."
)

# The "by" values a labels.json entry can carry, besides a model id
# ("claude-..."), which marks a judgment made by a run of this script.
LABEL_SOURCES = ("review", "first-pass", "hand", "term")
ISO_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def empty_labels() -> dict:
    return {"definition_version": DEFINITION_VERSION, "reviewed_through": "1970-01-01",
            "note": LABEL_NOTE, "labels": {}}


def label_problem(key, label) -> Optional[str]:
    """Why a labels.json entry cannot be used, or None. Entries are edited by
    hand (the documented override), so this is checked before any model call
    instead of failing in build_tracker() after the calls are paid for."""
    if not str(key).isdigit():
        return "the key is not a headline id"
    if not isinstance(label, dict):
        return "the entry is not an object"
    if not isinstance(label.get("match"), bool):
        return '"match" must be true or false'
    by = label.get("by")
    if not isinstance(by, str) or not (by in LABEL_SOURCES or by.startswith("claude-")):
        return f'"by" must be one of {", ".join(LABEL_SOURCES)} or a model id; got {by!r}'
    if not isinstance(label.get("on"), str) or not ISO_DAY.match(label["on"]):
        return f'"on" must be a YYYY-MM-DD date; got {label.get("on")!r}'
    if label["match"] and label.get("branch") not in BRANCH_KEYS:
        return (f'a match needs "branch" set to one of {", ".join(BRANCH_KEYS)}; '
                f'got {label.get("branch")!r}')
    if "roundup" in label and not isinstance(label["roundup"], bool):
        return '"roundup" must be true or false'
    if by == "hand" and not (isinstance(label.get("reason"), str) and label["reason"].strip()):
        return 'a "hand" entry needs a "reason"'
    return None


def load_labels(path: Path) -> dict:
    if not path.exists():
        return empty_labels()
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    if doc.get("definition_version") != DEFINITION_VERSION:
        raise SystemExit(
            f"{path.name} was made under definition version {doc.get('definition_version')}; "
            f"this script is on version {DEFINITION_VERSION}. Re-check the labels (--eval) and "
            "update definition_version in the file before running.")
    reviewed = doc.get("reviewed_through")
    if not isinstance(reviewed, str) or not ISO_DAY.match(reviewed):
        raise SystemExit(f"{path.name}: \"reviewed_through\" must be a YYYY-MM-DD date.")
    if not isinstance(doc.get("labels"), dict):
        raise SystemExit(f"{path.name}: \"labels\" must be an object.")
    problems = [f"  #{key}: {why}" for key, label in doc["labels"].items()
                if (why := label_problem(key, label))]
    if problems:
        raise SystemExit(f"{path.name} has {len(problems)} entry(ies) this script cannot use; "
                         "fix them before running:\n" + "\n".join(problems))
    return doc


def make_label(match: bool, by: str, on: str, branch: Optional[str] = None,
               roundup: bool = False, reason: Optional[str] = None) -> dict:
    """One labels.json entry. branch only on a match, roundup only when true,
    reason only on model judgments (so a bot-committed decision can be read
    in the diff)."""
    label = {"match": bool(match), "by": by, "on": on}
    if match:
        if branch not in BRANCH_KEYS:
            raise ValueError(f"a match needs a branch, got {branch!r}")
        label["branch"] = branch
        if roundup:
            label["roundup"] = True
    if reason:
        label["reason"] = reason
    return label


def dump_labels(doc: dict) -> str:
    """labels.json text: one entry per line, ids in numeric order, so a new
    entry is a one-line diff."""
    head = {k: v for k, v in doc.items() if k != "labels"}
    lines = [json.dumps(head, ensure_ascii=False, indent=2)[:-2] + ","]
    entries = sorted(doc["labels"].items(), key=lambda kv: int(kv[0]))
    lines.append('  "labels": {')
    for i, (key, label) in enumerate(entries):
        comma = "," if i < len(entries) - 1 else ""
        lines.append(f"    {json.dumps(key)}: {json.dumps(label, ensure_ascii=False)}{comma}")
    lines.append("  }")
    lines.append("}")
    return "\n".join(lines) + "\n"


def forced_rows(rows: list[dict], labels: dict) -> list[dict]:
    """Unlabelled rows that use the word itself. Any date; a labelled row is
    left alone (that is how a "hand" entry keeps one out)."""
    rx = TERM_RES[FORCED_TERM]
    return [r for r in rows if str(r["id"]) not in labels and rx.search(display_text(r))]


def pending_rows(rows: list[dict], labels: dict, use_topics: bool = True) -> list[dict]:
    """Candidates still waiting for a judgment: no label, whatever the date.
    A late ingest, a rescore or a retag can add a candidate to the period the
    review covered; the review's own rejections are recorded ("first-pass"),
    so an unlabelled row there was never read. Oldest first, so --limit works
    through a backlog in order."""
    rows = [r for r in rows if str(r["id"]) not in labels and is_candidate(r, use_topics)]
    return sorted(rows, key=lambda r: (r["date"], r["id"]))


def label_new_rows(rows: list[dict], doc: dict, today: str, use_topics: bool = True,
                   judge: Optional[Callable[[list], list]] = None,
                   limit: Optional[int] = None) -> dict:
    """Add labels for rows that have none; never touches an existing entry.

    `rows` are on-topic rows up to `through`. `judge` takes a list of rows and
    returns one result per row ({match, branch, roundup, reason, model}, None
    for a failed call, or "skipped" when --budget or --max-seconds stopped
    it). Without it,
    only the forced rows are labelled.

    Returns {"added": {id: label}, "judged", "failed", "skipped"}.
    """
    labels = doc["labels"]
    added: dict = {}

    def add(row, label):
        key = str(row["id"])
        if key in labels:
            raise RuntimeError(f"refusing to overwrite the label for #{key}")
        labels[key] = added[key] = label

    for row in forced_rows(rows, labels):
        add(row, make_label(True, "term", today, FORCED_BRANCH,
                            roundup=is_roundup_title(row["title"])))

    judged = failed = skipped = 0
    if judge is not None:
        todo = pending_rows(rows, labels, use_topics)
        if limit:
            todo = todo[:limit]
        for row, result in zip(todo, judge(todo) if todo else []):
            if result == "skipped":
                skipped += 1
            elif result is None:
                failed += 1
            else:
                judged += 1
                add(row, make_label(result["match"], result["model"], today, result.get("branch"),
                                    result.get("roundup", False), result.get("reason")))
    return {"added": added, "judged": judged, "failed": failed, "skipped": skipped}


# ---------------------------------------------------------------------------
# tracker.json
# ---------------------------------------------------------------------------


def round2(x: float) -> float:
    r = round(x, 2)
    return 0.0 if r == 0 else r  # no -0.0


def mean2(scores: list) -> Optional[float]:
    return round2(sum(scores) / len(scores)) if scores else None


def quarter_of(day: str) -> str:
    return f"{day[:4]}-Q{(int(day[5:7]) - 1) // 3 + 1}"


def quarter_end(quarter: str) -> str:
    year, q = int(quarter[:4]), int(quarter[-1])
    first_of_next = date(year + (q == 4), q * 3 % 12 + 1, 1)
    return (first_of_next - timedelta(days=1)).isoformat()


def quarters_between(first: str, last: str) -> list[str]:
    out, (y, q) = [], (int(first[:4]), (int(first[5:7]) - 1) // 3 + 1)
    end = quarter_of(last)
    while True:
        out.append(f"{y}-Q{q}")
        if out[-1] == end:
            return out
        y, q = (y + 1, 1) if q == 4 else (y, q + 1)


def sentiment_counts(scores: list) -> dict:
    pos = sum(1 for s in scores if s > NEUTRAL_BAND)
    neg = sum(1 for s in scores if s < -NEUTRAL_BAND)
    return {"pos": pos, "neu": len(scores) - pos - neg, "neg": neg}


def active_sources(path: Path = SOURCES_PATH) -> list[str]:
    with open(path) as f:
        return [s["name"] for s in json.load(f) if s.get("active", True)]


def build_tracker(rows: list[dict], doc: dict, sources: list[str], through: str,
                  generated_at: str, use_topics: bool = True) -> dict:
    """tracker.json from on-topic rows up to `through` and the labels.
    Counts, the mean and every breakdown leave round-ups out; the story list
    keeps them, flagged."""
    if not rows:
        raise SystemExit("The export has no on-topic rows up to " + through)
    labels = doc["labels"]
    first_date = min(r["date"] for r in rows)

    stories = []
    for r in rows:
        label = labels.get(str(r["id"]))
        if not label or not label["match"]:
            continue
        stories.append({
            "id": r["id"], "date": r["date"], "source": r["source"], "title": r["title"],
            "url": r.get("url"), "score": r["score"], "rationale": r.get("rationale"),
            "collection": r.get("collection"), "branch": label["branch"],
            "roundup": bool(label.get("roundup")), "uses_term": terms_in(r),
            "labelled_by": label["by"],
        })
    stories.sort(key=lambda s: (s["date"], s["id"]), reverse=True)
    counted = [s for s in stories if not s["roundup"]]

    universe_by_quarter: dict = {}
    for r in rows:
        q = quarter_of(r["date"])
        universe_by_quarter[q] = universe_by_quarter.get(q, 0) + 1
    by_quarter = []
    for q in quarters_between(first_date, through):
        in_q = [s for s in counted if quarter_of(s["date"]) == q]
        universe = universe_by_quarter.get(q, 0)
        by_quarter.append({
            "quarter": q, "count": len(in_q), "universe": universe,
            "per_1000": round2(len(in_q) / universe * 1000) if universe else 0.0,
            "backfill": sum(1 for s in in_q if s["collection"] == "backfill"),
            "rss": sum(1 for s in in_q if s["collection"] != "backfill"),
            "partial": q == quarter_of(through) and through != quarter_end(q),
        })

    by_source = sorted(
        ({"source": name, "count": sum(1 for s in counted if s["source"] == name)}
         for name in sources),
        key=lambda x: (-x["count"], x["source"]))

    return {
        "version": TRACKER_VERSION,
        "generated_at": generated_at,
        "definition_version": DEFINITION_VERSION,
        "definition": DEFINITION,
        "first_date": first_date,
        "through": through,
        "universe": {"headlines": len(rows), "mean": mean2([r["score"] for r in rows])},
        "terms": count_terms(rows),
        "coverage": {
            "count": len(counted),
            "roundups": len(stories) - len(counted),
            "pending": len(pending_rows(rows, labels, use_topics)),
            "reviewed_through": doc["reviewed_through"],
            "candidates": sum(1 for r in rows if is_candidate(r, use_topics)),
            "mean": mean2([s["score"] for s in counted]),
            **sentiment_counts([s["score"] for s in counted]),
            "by_branch": [
                {"branch": b["branch"], "label": b["label"],
                 "count": sum(1 for s in counted if s["branch"] == b["branch"])}
                for b in DEFINITION["branches"]],
            "by_quarter": by_quarter,
            "by_source": by_source,
            "stories": stories,
        },
    }


def same_tracker(a: Optional[dict], b: Optional[dict]) -> bool:
    """Equal apart from generated_at."""
    if a is None or b is None:
        return a is b
    strip = lambda t: {k: v for k, v in t.items() if k != "generated_at"}  # noqa: E731
    return strip(a) == strip(b)


def describe_changes(old: Optional[dict], new: dict) -> list[str]:
    """Human-readable differences between two tracker.json contents."""
    if old is None:
        return ["tracker.json does not exist yet"]
    if same_tracker(old, new):
        return []
    lines = []

    def scalar(label, a, b):
        if a != b:
            lines.append(f"{label}: {a} -> {b}")

    scalar("through", old.get("through"), new["through"])
    for key in ("headlines", "mean"):
        scalar(f"universe.{key}", (old.get("universe") or {}).get(key), new["universe"][key])
    old_cov, new_cov = old.get("coverage") or {}, new["coverage"]
    for key in ("count", "roundups", "pending", "candidates", "mean", "pos", "neu", "neg"):
        scalar(f"coverage.{key}", old_cov.get(key), new_cov[key])
    old_terms = {t["key"]: t for t in old.get("terms") or []}
    for t in new["terms"]:
        scalar(f"term {t['label']!r} matches", (old_terms.get(t["key"]) or {}).get("matches"),
               t["matches"])
    old_ids = {s["id"] for s in old_cov.get("stories") or []}
    new_ids = {s["id"] for s in new_cov["stories"]}
    for s in new_cov["stories"]:
        if s["id"] not in old_ids:
            lines.append(f"+ story #{s['id']} {s['date']} {s['source']}: {s['title'][:70]}")
    for sid in sorted(old_ids - new_ids):
        lines.append(f"- story #{sid} no longer listed")
    return lines or ["details changed (stories' fields, the quarter or outlet tables)"]


# ---------------------------------------------------------------------------
# The model pass and --eval
# ---------------------------------------------------------------------------


def make_judge(client, model: str, effort: str, spend, budget: Optional[float], workers: int,
               max_seconds: Optional[float] = None):
    """A judge(rows) -> results function for label_new_rows(), running the
    calls on a small thread pool. No call starts once the spend reaches
    `budget` or `max_seconds` have passed (those rows come back "skipped" and
    stay pending), and an unexpected error costs only its own row: the files
    are written at the end of main(), so the run must always get there, and
    a slow or failing API (the SDK retries a 429 or 529 with ~15s of backoff)
    must not carry it past the workflow step's timeout first."""
    started = time.monotonic()

    def one(row):
        if budget is not None and spend.usd >= budget:
            return "skipped"
        if max_seconds is not None and time.monotonic() - started >= max_seconds:
            return "skipped"
        try:
            return judge_one(client, row, model, spend.add, effort)
        except Exception as e:  # not an API error: lose this row, not the whole run
            print(f"  Unexpected error on #{row['id']}: {e!r}")
            return None

    def judge(rows: list[dict]) -> list:
        if not rows:
            return []
        # The first call goes alone so that, if the prompt is cacheable, it
        # writes the cache once instead of every worker paying for a write.
        results = [one(rows[0])]
        with ThreadPoolExecutor(workers) as pool:
            results.extend(pool.map(one, rows[1:]))
        return results

    return judge


def eval_selection(doc: dict, seed: int = 20261210) -> list[tuple]:
    """(id, label) pairs --eval re-judges: every "review" match and an
    equal-sized sample of "review" rejections, the same sample every time.
    Only the voted decisions: a "first-pass" rejection was one reader's call
    and never went to the vote, so it is not the reference the model is
    checked against (and the rows the first pass dropped would make the
    rejections easier than the ones the vote settled). "hand", "term" and
    model entries are left out too."""
    review = [(int(k), v) for k, v in doc["labels"].items() if v["by"] == "review"]
    matches = sorted((p for p in review if p[1]["match"]), key=lambda p: p[0])
    rejections = sorted((p for p in review if not p[1]["match"]), key=lambda p: p[0])
    sample = random.Random(seed).sample(rejections, min(len(matches), len(rejections)))
    return matches + sorted(sample, key=lambda p: p[0])


def eval_report(pairs: list[tuple]) -> dict:
    """Agreement figures from (row, review label, model result) triples."""
    agree = sum(1 for _, label, res in pairs if res["match"] == label["match"])
    matches = [(r, lab, res) for r, lab, res in pairs if lab["match"]]
    rejections = [(r, lab, res) for r, lab, res in pairs if not lab["match"]]
    found = sum(1 for _, _, res in matches if res["match"])
    kept_out = sum(1 for _, _, res in rejections if not res["match"])
    said_yes = found + (len(rejections) - kept_out)
    return {
        "n": len(pairs), "agree": agree,
        "matches": len(matches), "found": found,
        "rejections": len(rejections), "kept_out": kept_out,
        "recall": found / len(matches) if matches else None,
        "precision": found / said_yes if said_yes else None,
        "same_branch": sum(1 for _, lab, res in matches
                           if res["match"] and res["branch"] == lab.get("branch")),
        "same_roundup": sum(1 for _, lab, res in matches
                            if res["match"] and res["roundup"] == bool(lab.get("roundup"))),
        "disagreements": [(r, lab, res) for r, lab, res in pairs if res["match"] != lab["match"]],
    }


def run_eval(args, rows_by_id: dict, doc: dict, client, spend) -> None:
    selection = [(i, lab) for i, lab in eval_selection(doc) if i in rows_by_id]
    if args.limit:
        # Keep the sample balanced: eval_selection lists every match first.
        matches = [p for p in selection if p[1]["match"]]
        rejections = [p for p in selection if not p[1]["match"]]
        selection = matches[:(args.limit + 1) // 2] + rejections[:args.limit // 2]
    if not selection:
        raise SystemExit("No \"review\" labels with a row in this export to evaluate.")
    estimate = len(selection) * EST_USD_PER_CALL
    print(f"Evaluating {len(selection)} review-labelled row(s) with {args.model} "
          f"({args.effort} effort); nothing is written")
    print(f"Estimated spend: about ${estimate:.2f}")
    if args.budget is not None and estimate > args.budget:
        raise SystemExit(f"That is over --budget ${args.budget:.2f}; not starting.")
    judge = make_judge(client, args.model, args.effort, spend, args.budget, args.workers,
                       args.max_seconds)
    results = judge([rows_by_id[i] for i, _ in selection])
    pairs = [(rows_by_id[i], lab, res) for (i, lab), res in zip(selection, results)
             if isinstance(res, dict)]
    missing = len(selection) - len(pairs)
    if not pairs:
        raise SystemExit("Every call failed; check the API key and credit.")
    rep = eval_report(pairs)
    print(f"Agreement with the review: {rep['agree']}/{rep['n']} ({rep['agree'] / rep['n']:.1%})")
    if rep["matches"]:
        print(f"  recall: {rep['found']}/{rep['matches']} review matches found "
              f"({rep['recall']:.1%}); same branch on {rep['same_branch']}, "
              f"same round-up flag on {rep['same_roundup']}")
    if rep["rejections"]:
        print(f"  rejections kept out: {rep['kept_out']}/{rep['rejections']}")
    if rep["precision"] is not None:
        print(f"  precision on this sample: {rep['precision']:.1%} "
              "(the sample is half matches; real candidates are ~2% matches)")
    if missing:
        print(f"  {missing} row(s) had no answer (failed call or budget)")
    for row, lab, res in rep["disagreements"]:
        print(f"  #{row['id']} {row['date']} {row['source']}: {row['title'][:80]}\n"
              f"      review {'IN' if lab['match'] else 'OUT'}, model "
              f"{'IN (' + res['branch'] + ')' if res['match'] else 'OUT'}: {res['reason']}")
    spend.report()


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true",
                        help="write labels.json and tracker.json (default: dry run)")
    parser.add_argument("--export", default=str(EXPORT_JSON), metavar="PATH",
                        help="headlines export to read (default data/export/headlines.json)")
    parser.add_argument("--today", metavar="YYYY-MM-DD",
                        help="treat this as today (default: today in UTC); the day before it "
                             "is the last day that can be counted")
    parser.add_argument("--no-model", action="store_true",
                        help="make no model calls; unlabelled candidates stay pending")
    parser.add_argument("--limit", type=int, default=None,
                        help="max rows to judge, oldest first (with --eval: split evenly "
                             f"between matches and rejections; dry-run default: {DRY_RUN_SAMPLE})")
    parser.add_argument("--budget", type=float, default=None,
                        help="do not start if the estimate exceeds this many dollars, and stop "
                             "calling once the running spend reaches it")
    parser.add_argument("--max-seconds", type=float, default=None,
                        help="start no new call after this many seconds; the rest stay pending "
                             "(keeps the workflow step inside its timeout)")
    parser.add_argument("--eval", action="store_true",
                        help="re-judge the \"review\" labels (all matches and as many "
                             "rejections; not the \"first-pass\" ones) and print agreement; "
                             "writes nothing")
    parser.add_argument("--model", default=JUDGE_MODEL, choices=sorted(JUDGE_FALLBACK),
                        help=f"judging model (default {JUDGE_MODEL})")
    parser.add_argument("--effort", default=JUDGE_EFFORT, choices=["low", "medium", "high"],
                        help=f"effort level (default {JUDGE_EFFORT})")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--labels", default=str(LABELS_PATH), metavar="PATH",
                        help="labels file (default data/neuralese/labels.json)")
    parser.add_argument("--out", default=str(TRACKER_PATH), metavar="PATH",
                        help="tracker file (default data/neuralese/tracker.json)")
    args = parser.parse_args()
    if args.eval and (args.apply or args.no_model):
        raise SystemExit("--eval only reads and always calls the model; drop --apply / --no-model.")

    today = date.fromisoformat(args.today) if args.today else datetime.now(timezone.utc).date()
    labels_path, tracker_path = Path(args.labels), Path(args.out)

    all_rows = load_export(Path(args.export))
    through = compute_through(all_rows, today)
    rows = on_topic_rows(all_rows, through)
    use_topics = export_has_topics(all_rows)
    doc = load_labels(labels_path)
    old_tracker = json.loads(tracker_path.read_text()) if tracker_path.exists() else None

    print(f"Export: {args.export}")
    print(f"  {len(all_rows):,} rows, latest date {max(r['date'] for r in all_rows)}; "
          f"counting through {through} (today is {today})")
    if not use_topics:
        print("  WARNING: THIS EXPORT HAS NO TOPIC TAGS. Candidates come from the keyword rules "
              "only, which miss most\n  of the pool (topics safety/science). Run the export "
              "workflow, or pass --export a file with topics.")
        if args.apply:
            raise SystemExit("Not writing: tracker.json's candidate and pending counts need the "
                             "topic tags. Rerun without --apply to preview.")
    if old_tracker and (old_tracker.get("through") or "") > through:
        msg = (f"tracker.json already runs through {old_tracker['through']}; this export would "
               f"take it back to {through}.")
        if args.apply:
            raise SystemExit(msg + " Not writing. Use a newer export (or delete tracker.json "
                                   "to rebuild from this one).")
        print("  WARNING: " + msg)

    if args.eval:
        from fetch_and_build import _get_claude_client
        from tag_topics import Spend
        client = _get_claude_client()
        if client is None:
            raise SystemExit("ANTHROPIC_API_KEY (and the anthropic package) are required.")
        run_eval(args, {r["id"]: r for r in all_rows}, doc, client, Spend())
        pending = pending_rows(rows, doc["labels"], use_topics)
        print(f"Pending (unlabelled candidates): {len(pending)}")
        return

    pending = pending_rows(rows, doc["labels"], use_topics)
    candidates = sum(1 for r in rows if is_candidate(r, use_topics))
    by_counts: dict = {}
    for lab in doc["labels"].values():
        by_counts[lab["by"]] = by_counts.get(lab["by"], 0) + 1
    print(f"  {len(rows):,} on-topic headlines; {candidates:,} candidates; "
          f"{len(doc['labels']):,} labelled ("
          + ", ".join(f"{n:,} {by}" for by, n in sorted(by_counts.items())) +
          f"); the review covered dates through {doc['reviewed_through']}")
    print(f"Pending (unlabelled candidates): {len(pending)}")

    # The model pass.
    judge = spend = None
    blocked = None  # why the pass could not run although rows were waiting
    limit = args.limit if args.limit else (None if args.apply else DRY_RUN_SAMPLE)
    to_judge = len(pending[:limit] if limit else pending)
    if args.no_model:
        if pending:
            print("  --no-model: leaving them pending")
    elif to_judge:
        estimate = to_judge * EST_USD_PER_CALL
        print(f"Judging {to_judge} row(s) with {args.model} ({args.effort} effort)"
              f"{'' if args.apply else ' (dry run, nothing is written)'}")
        print(f"Estimated spend: about ${estimate:.2f}")
        if args.budget is not None and estimate > args.budget:
            blocked = f"the estimate is over --budget ${args.budget:.2f}; no calls made"
        else:
            from fetch_and_build import _get_claude_client
            from tag_topics import Spend
            client = _get_claude_client()
            if client is None:
                blocked = "ANTHROPIC_API_KEY (and the anthropic package) are required to judge"
            else:
                spend = Spend()
                judge = make_judge(client, args.model, args.effort, spend, args.budget,
                                   args.workers, args.max_seconds)
        if blocked:
            print(f"  Not judging: {blocked}.")

    had_term_story = any(lab["by"] == "term" for lab in doc["labels"].values())
    outcome = label_new_rows(rows, doc, today.isoformat(), use_topics, judge, limit)
    added = outcome["added"]
    by_id = {r["id"]: r for r in rows}

    if judge is not None:
        print(f"{outcome['judged']} judged, {outcome['failed']} failed (left pending)"
              + (f", {outcome['skipped']} not called (--budget or --max-seconds reached; "
                 "left pending)" if outcome["skipped"] else ""))
    if added:
        print(f"New labels ({len(added)}):")
        for key, label in sorted(added.items(), key=lambda kv: int(kv[0])):
            row = by_id[int(key)]
            verdict = (f"IN ({label['branch']}{', round-up' if label.get('roundup') else ''})"
                       if label["match"] else "OUT")
            print(f"  #{key} {row['date']} {row['source']}: {row['title'][:70]}\n"
                  f"      {verdict}, by {label['by']}"
                  + (f": {label['reason']}" if label.get("reason") else ""))
    else:
        print("New labels: none")
    if not had_term_story and any(lab["by"] == "term" for lab in added.values()):
        print("NOTE: the first tracked headline using the word \"neuralese\" has appeared. "
              "The page's \"never in a headline\" copy needs a look.")
    if spend is not None:
        spend.report()

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tracker = build_tracker(rows, doc, active_sources(), through, generated_at, use_topics)
    cov = tracker["coverage"]
    lost = [k for k, lab in doc["labels"].items() if lab["match"] and int(k) not in by_id]
    if lost:
        print(f"  {len(lost)} labelled match(es) are not among the on-topic rows of this export "
              f"and are left out: {', '.join(sorted(lost, key=int))}")

    def signed(x):
        return "n/a" if x is None else f"{x:+.2f}"

    print(f"Tracker through {through}: {cov['count']} stories + {cov['roundups']} round-up(s); "
          f"mean {signed(cov['mean'])} vs {signed(tracker['universe']['mean'])} for all "
          f"{tracker['universe']['headlines']:,} headlines; {cov['pos']} positive, "
          f"{cov['neu']} neutral, {cov['neg']} negative; {cov['pending']} pending")
    print("Terms: " + "; ".join(
        f"{t['label']} {t['matches']} ({t['in_title']} in titles)" for t in tracker["terms"]))

    changes = describe_changes(old_tracker, tracker)
    print("Changes to tracker.json:" + ("" if changes else " none"))
    for line in changes:
        print(f"  {line}")

    if args.apply:
        if added or not labels_path.exists():
            labels_path.parent.mkdir(parents=True, exist_ok=True)
            labels_path.write_text(dump_labels(doc), encoding="utf-8")
            print(f"Wrote {labels_path} ({len(doc['labels'])} labels)")
        if changes:
            tracker_path.parent.mkdir(parents=True, exist_ok=True)
            tracker_path.write_text(
                json.dumps(tracker, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"Wrote {tracker_path}")
        else:
            print("tracker.json is up to date; not rewritten")
    else:
        print("Dry run complete — nothing was written.")

    # Exit nonzero so the export workflow's step reports a failure (it opens a
    # neuralese-tracker issue; the export itself is still committed).
    if args.apply and blocked:
        raise SystemExit(f"{to_judge} candidate(s) were not judged: {blocked}.")
    if args.apply and mostly_failed(outcome["judged"], outcome["failed"]):
        raise SystemExit(f"Judging failed for {outcome['failed']} of "
                         f"{outcome['judged'] + outcome['failed']} row(s); check the API key "
                         "and credit. They stay pending and the next run retries them.")


if __name__ == "__main__":
    main()
