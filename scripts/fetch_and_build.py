#!/usr/bin/env python3
"""AI Sentiment Index — fetch RSS headlines, score sentiment, write to Supabase."""

import calendar
import html
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
from statistics import mean

import feedparser
from dotenv import load_dotenv
from supabase import create_client
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer

try:
    from anthropic import Anthropic
except ImportError:
    Anthropic = None

load_dotenv()

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

# Canonical source list lives in data/sources.json and is shared with the
# frontend (lib/types.ts). Python derives RSS_FEEDS (name→rss) here.
_SOURCES_PATH = Path(__file__).resolve().parent.parent / "data" / "sources.json"
with open(_SOURCES_PATH) as _f:
    SOURCES = json.load(_f)

# Retired sources ("active": false) keep their raw rows in `headlines` but are
# no longer fetched, health-checked, or counted in daily_scores (the site
# hides them entirely).
RSS_FEEDS: dict[str, str] = {
    s["name"]: s["rss"] for s in SOURCES if s.get("active", True)
}

AI_KEYWORDS = [
    "artificial intelligence", " ai ", " ai,", " ai.", " ai:", " ai'",
    " ai\u2019", "ai-powered", "ai-generated", "ai-driven",
    "chatgpt", "openai", "claude", "anthropic", "gemini", "gpt-",
    "llm", "large language model", "machine learning", "deep learning",
    "neural network", "generative ai", "gen ai", "copilot",
    "midjourney", "stable diffusion", "dall-e", "deepfake", "deepmind",
    "ai model", "ai startup", "ai regulation", "ai safety",
    "foundation model", "transformer model",
]

POSITIVE_BOOSTS = {
    "breakthrough": 0.3, "discovery": 0.25, "innovation": 0.2,
    "enables": 0.2, "empower": 0.2, "revolutioniz": 0.2,
    "adoption": 0.15, "advance": 0.15, "improve": 0.15,
    "boost": 0.15, "transform": 0.15, "solve": 0.15,
    "open source": 0.1, "open-source": 0.1,
    "funding": 0.1, "investment": 0.05, "partnership": 0.1,
    "collaboration": 0.1,
}
NEGATIVE_BOOSTS = {
    "hype": -0.2, "bubble": -0.25, "overhyped": -0.3,
    "threat": -0.15, "replace jobs": -0.2, "job loss": -0.25,
    "surveillance": -0.2, "lawsuit": -0.2, "sued": -0.2,
    "ban": -0.15, "banned": -0.15, "banning": -0.15,
    "restrict": -0.1,
    "existential risk": -0.35, "existential crisis": -0.35,
    "existential threat": -0.35, "extinction": -0.35,
    "catastrophic": -0.3, "apocalyp": -0.3, "doomsday": -0.3,
    "superintelligence": -0.15,
    "hallucinate": -0.15, "hallucination": -0.15, "bias": -0.15,
    "layoff": -0.2, "copyright": -0.15, "plagiarism": -0.2,
    "scraping": -0.1, "deepfake": -0.2,
    "misinformation": -0.2, "disinformation": -0.2,
}
CONTEXT_OVERRIDES = {
    "cuts cost": 0.25, "cuts time": 0.25, "cut cost": 0.25,
    "cuts development": 0.25, "eliminates": 0.2, "disrupts": 0.1,
}

# Terms that need word-boundary matching to avoid substring false positives.
# e.g. "ban" must not match "bank", "hype" must not match "hyperscaler".
_WORD_BOUNDARY_TERMS = {"ban", "banned", "banning", "hype", "bias", "boost", "solve"}

DATA_START_DATE = "2026-02-28"

# RSS feeds surface ~1 week of items, so titles older than this can't
# reappear; keeps the dedup query bounded as the table grows. The DB unique
# constraint on (title_normalized, source, date) is the final guard anyway.
DEDUP_LOOKBACK_DAYS = 14

# Outlets edit headlines after publishing, and an edited title is a new
# (title_normalized, source, date) key, so the same article used to be stored
# once per wording. An entry is also skipped when its outlet already has the
# same article URL (normalize_url) dated within this many days. Wider gaps are
# usually republished or evergreen pages (monthly deal posts, live hubs) and
# are kept. scripts/dedupe_urls.py applies the same rule to stored rows.
URL_DEDUP_DAYS = 1

# Feeds dark (zero raw entries) for this many consecutive runs trigger a
# nonzero exit, which fires the workflow's ingestion-failure issue.
# 8 runs ≈ 2 days at the 6h cadence.
FEED_DARK_THRESHOLD = 8

# A feed that still returns entries but whose newest one is older than this
# is frozen (e.g. a stale Feedburner mirror serving HTTP 200 with old items)
# and also fails the run. Zero-entry detection alone can't see this.
# 96h, not 48h: low-volume feeds (NPR, MIT Tech Review) routinely go quiet
# over a holiday weekend, which tripped 8 false alarms in Oct 2026.
FEED_STALE_HOURS = 96

# Supabase connection
SUPABASE_URL = os.getenv("NEXT_PUBLIC_SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

# Claude scoring
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY")
# Opus 5.5 at medium effort. On a 120-headline sample scored against a blind
# three-rater Fable 5.2 reference (2026-12), Opus 5.5 had about half the
# sentiment error of Haiku 5.5 (MAE 0.05 vs 0.10) and dropped no real AI
# stories as off-topic. Sonnet 5.5 was no better than Haiku (0.09), and
# effort made no measurable difference on Opus (low/medium/high:
# 0.054/0.052/0.049).
# Changing the model or prompt shifts scores — rescore history after
# (scripts/rescore.py --all) so the series stays internally consistent.
CLAUDE_MODEL = "claude-opus-5-5"
CLAUDE_EFFORT = "medium"
# Tried only when CLAUDE_MODEL's safety classifier declines a headline
# (stories about bioweapons, malware and the like). Each model declines
# different ones, so the previous scorer covers most of the gap.
CLAUDE_FALLBACK_MODEL = "claude-haiku-5-5"
# Thinking counts toward this. Observed per-headline maximum is ~250 tokens.
CLAUDE_MAX_TOKENS = 2048
CLAUDE_SCORING_PROMPT = """You score news headlines for the AI Sentiment Index, a daily measure of how major outlets cover AI.

For each headline (with optional summary) return:

about_ai — true only when AI is a substantive subject of the story: AI technology, models or products; companies' AI work or AI business (funding, revenue, chips and data centers built for AI); AI policy, regulation or lawsuits; or AI's effects on people, jobs, culture or the economy. False when AI only appears in passing — a buying guide, gadget review, or general tech/business story that mentions AI once, or a story about a company that isn't about its AI.

sentiment — the story's stance toward AI, from -1.0 (strongly negative for AI) to +1.0 (strongly positive for AI); 0.0 is neutral or mixed. Score the stance, not the tone of the words:
- "Anthropic Wins Court Order Pausing Ban" is positive for AI (an AI company won), despite "ban" and "court".
- "AI replaces 500 jobs" is negative for AI, even though it shows AI capability.
- Funding, launches, partnerships, adoption and breakthroughs lean positive.
- Bans, lawsuits, safety failures, job losses, bubble warnings and backlash lean negative.
- Straight reporting or genuinely mixed signals sit near 0.0.
When about_ai is false, give your best stance score anyway; it is not used.

rationale — one plain sentence, 20 words at most, giving the reason for the sentiment score: the concrete development in the story and why it is good or bad for AI, or why it is neutral. Use only what the title and summary say: no outside knowledge, and no names, figures, causes or reactions they don't state. Keep the story's own level of certainty (a claim stays a claim, "could" stays "could"), and when they say little, say little. When about_ai is false, say instead why AI is incidental. Write for a reader skimming a list of headlines: don't repeat the headline. State what happened and what it means for AI rather than labelling it: no verdict words ("positive", "negative", "mixed", "neutral", "mildly"), and nothing about how the story frames or presents things."""

# Property order is the order the model writes them in. The rationale comes
# last on purpose: the score is written before the reason, so the reason's
# wording cannot anchor it, and in blind judging the reason-after-score order
# explained the "why" most reliably (2026-12, data/eval gold set). Asking for
# the rationale at all moved gold-set MAE from 0.05 to 0.06.
CLAUDE_OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "about_ai": {"type": "boolean"},
        "sentiment": {"type": "number"},
        "rationale": {"type": "string"},
    },
    "required": ["about_ai", "sentiment", "rationale"],
    "additionalProperties": False,
}
RATIONALE_MAX_CHARS = 300  # the prompt asks for one short sentence; this is a backstop

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def strip_html(text: str) -> str:
    return re.sub(r"<[^>]+>", "", text).strip()


def normalize_text(text: str) -> str:
    """Normalize curly quotes/dashes to ASCII equivalents for deduplication."""
    return (
        text.replace("\u2018", "'").replace("\u2019", "'")   # ' '
        .replace("\u201A", "'").replace("\u201B", "'")       # ‚ ‛
        .replace("\u201C", '"').replace("\u201D", '"')       # " "
        .replace("\u201E", '"').replace("\u201F", '"')       # „ ‟
        .replace("\u2013", "-").replace("\u2014", "--")       # – —
        .strip()
    )


def normalize_url(url: Optional[str]) -> Optional[str]:
    """Article identity for duplicate detection: drop the scheme, a leading
    www., the query string (RSS links carry tracking params), the fragment and
    a trailing slash, and lowercase. None for an empty URL."""
    if not url or not url.strip():
        return None
    u = url.strip().split("#", 1)[0].split("?", 1)[0].rstrip("/").lower()
    return re.sub(r"^https?://(www\.)?", "", u) or None


def _days_apart(a: str, b: str) -> int:
    return abs((datetime.strptime(a, "%Y-%m-%d") - datetime.strptime(b, "%Y-%m-%d")).days)


def is_url_duplicate(h: dict, known: dict[tuple[str, str], list[str]]) -> bool:
    """True if `known` (keyed (source, normalize_url)) holds a date within
    URL_DEDUP_DAYS of this headline's date."""
    key = normalize_url(h.get("url"))
    if key is None:
        return False
    return any(
        _days_apart(h["date"], d) <= URL_DEDUP_DAYS
        for d in known.get((h["source"], key), [])
    )


def remember_url(h: dict, known: dict[tuple[str, str], list[str]]) -> None:
    key = normalize_url(h.get("url"))
    if key is not None:
        known.setdefault((h["source"], key), []).append(h["date"])


def is_ai_related(title: str, summary: str = "") -> bool:
    t = f" {title.lower()} {summary.lower()} "
    return any(kw in t for kw in AI_KEYWORDS)


def parse_date(entry) -> str:
    for field in ("published_parsed", "updated_parsed"):
        parsed = entry.get(field)
        if parsed:
            try:
                return time.strftime("%Y-%m-%d", parsed)
            except Exception:
                pass
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def entry_datetime(entry) -> Optional[datetime]:
    """Full publish time of a feed entry (UTC), or None if unparseable.
    parse_date() falls back to 'today', which would mask a stale feed, so
    health checks use this instead."""
    for field in ("published_parsed", "updated_parsed"):
        parsed = entry.get(field)
        if parsed:
            try:
                return datetime.fromtimestamp(calendar.timegm(parsed), timezone.utc)
            except Exception:
                pass
    return None


def get_supabase():
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise SystemExit("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env")
    return create_client(SUPABASE_URL, SUPABASE_KEY)


# ---------------------------------------------------------------------------
# Fetch & Filter
# ---------------------------------------------------------------------------

def fetch_headlines() -> tuple[list[dict], dict[str, int], dict[str, datetime]]:
    """Fetch all feeds. Returns (ai_headlines, raw_entry_count_per_source,
    newest_entry_time_per_source).

    The raw counts feed health tracking: feedparser does not raise on HTTP
    errors — a dead feed just parses to zero entries — so the except below
    almost never fires and absence of entries is the real failure signal.
    The newest-entry times catch the other failure mode: a frozen feed that
    still returns old items. Sources with no parseable dates are omitted.
    """
    seen_titles: set[str] = set()
    results = []
    entry_counts: dict[str, int] = {}
    newest: dict[str, datetime] = {}
    for source, url in RSS_FEEDS.items():
        try:
            feed = feedparser.parse(url)
            entry_counts[source] = len(feed.entries)
            times = [t for t in map(entry_datetime, feed.entries) if t]
            if times:
                newest[source] = max(times)
            for entry in feed.entries:
                title = normalize_text(entry.get("title", "").strip())
                if not title or title in seen_titles:
                    continue
                seen_titles.add(title)
                summary = normalize_text(strip_html(entry.get("summary", "")))
                date = parse_date(entry)
                if date < DATA_START_DATE:
                    continue
                if is_ai_related(title, summary):
                    results.append({
                        "title": title,
                        "summary": summary,
                        "url": entry.get("link", ""),
                        "source": source,
                        "date": date,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    })
        except Exception as e:
            entry_counts[source] = 0
            print(f"Warning: failed to fetch {source}: {e}")
    return results, entry_counts, newest


# ---------------------------------------------------------------------------
# Sentiment
# ---------------------------------------------------------------------------

def _term_in_text(term: str, text: str) -> bool:
    """Check if *term* appears in *text*, using word boundaries for short
    terms that are prone to substring false-positives (e.g. 'ban' vs 'bank')."""
    if term in _WORD_BOUNDARY_TERMS:
        return bool(re.search(rf"\b{re.escape(term)}\b", text))
    return term in text


def domain_adjust(text: str, base_score: float) -> float:
    t = text.lower()
    adjustment = 0.0
    for term, boost in POSITIVE_BOOSTS.items():
        if _term_in_text(term, t):
            adjustment += boost
    for term, boost in NEGATIVE_BOOSTS.items():
        if _term_in_text(term, t):
            adjustment += boost
    for term, boost in CONTEXT_OVERRIDES.items():
        if _term_in_text(term, t):
            adjustment += boost
    adjusted = base_score + adjustment
    return max(-1.0, min(1.0, adjusted))


def _get_claude_client():
    """Return an Anthropic client if the SDK and API key are available."""
    if Anthropic is None or not ANTHROPIC_API_KEY:
        return None
    # The SDK retries 429/529/5xx and connection errors with backoff.
    return Anthropic(api_key=ANTHROPIC_API_KEY, max_retries=5)


def claude_request(text: str, model: str = CLAUDE_MODEL, cache_ttl: Optional[str] = None) -> dict:
    """Request body for scoring one headline; shared by ingest and the batch
    rescore so both paths score identically.

    The system prompt and output schema are ~960 of the ~1,120 input tokens and
    identical on every call, so they are marked cacheable: after the first
    call in a run the rest read them at 5% of the input price. Editing the
    prompt or schema simply starts a new cache entry."""
    cache = {"type": "ephemeral"}
    if cache_ttl:
        cache["ttl"] = cache_ttl
    return {
        "model": model,
        "max_tokens": CLAUDE_MAX_TOKENS,
        "system": [{"type": "text", "text": CLAUDE_SCORING_PROMPT, "cache_control": cache}],
        # Some feeds leave HTML entities in titles ("Anthropic&#8217;s"); the
        # model should read, and quote in its rationale, the real characters.
        "messages": [{"role": "user", "content": html.unescape(text)}],
        "output_config": {
            "effort": CLAUDE_EFFORT,
            "format": {"type": "json_schema", "schema": CLAUDE_OUTPUT_SCHEMA},
        },
    }


def parse_claude_message(msg) -> Optional[dict]:
    """{sentiment, about_ai, rationale} from a finished response, or None if
    the model stopped early (a safety refusal or max_tokens)."""
    if msg.stop_reason != "end_turn":
        return None
    parsed = json.loads(next(b.text for b in msg.content if b.type == "text"))
    rationale = " ".join(html.unescape(str(parsed.get("rationale") or "")).split())
    rationale = rationale[:RATIONALE_MAX_CHARS]
    return {
        "sentiment": max(-1.0, min(1.0, float(parsed["sentiment"]))),
        "about_ai": bool(parsed["about_ai"]),
        "rationale": rationale or None,
    }


def _score_one_claude(client, text: str, on_response=None, on_error=None) -> Optional[dict]:
    """Score one headline with Claude. Returns {sentiment, about_ai,
    rationale, model} — model being whichever actually scored it — or None on
    failure so the caller can fall back to VADER.
    A safety refusal from CLAUDE_MODEL is retried once on CLAUDE_FALLBACK_MODEL.
    on_response, if given, sees every response (rescore.py totals token usage);
    on_error sees an exception, which is how a caller tells a failed call (API
    down, no credit) from a headline both models declined."""
    try:
        for model in (CLAUDE_MODEL, CLAUDE_FALLBACK_MODEL):
            resp = client.messages.create(**claude_request(text, model))
            if on_response:
                on_response(resp)
            result = parse_claude_message(resp)
            if result is not None:
                return {**result, "model": model}
            print(f"  {model} stopped early ({resp.stop_reason})")
            if resp.stop_reason != "refusal":
                break
        return None
    except Exception as e:
        print(f"  Claude scoring error: {e}")
        if on_error:
            on_error(e)
        return None


def score_headlines(headlines: list[dict]) -> list[dict]:
    analyzer = SentimentIntensityAnalyzer()
    claude = _get_claude_client()

    if claude:
        print(f"Scoring {len(headlines)} headlines with Claude ({CLAUDE_MODEL})...")
    else:
        print(f"Scoring {len(headlines)} headlines with VADER (no ANTHROPIC_API_KEY)...")

    # Consecutive failed Claude calls (errors, not refusals). Each has already been retried
    # by the SDK with backoff (~15s on a 429), so when the account is out of
    # credit or over its spend cap a whole run of them would outlast the
    # workflow's timeout before anything is saved. After three in a row, stop
    # asking and let VADER finish the run; main() raises the alert.
    claude_failures = 0

    for i, h in enumerate(headlines):
        text = h["title"]
        if h.get("summary"):
            text = f"{text}. {h['summary']}"

        # Always compute VADER as baseline / score_raw
        base = analyzer.polarity_scores(text)["compound"]
        h["score_raw"] = round(base, 4)

        # Use Claude if available, fall back to VADER + domain adjustments.
        # Record which scorer actually produced `score` so we can audit
        # signal origins after model swaps.
        # about_ai stays None for VADER rows: unknown, so they're kept.
        h["about_ai"] = None
        h["rationale"] = None
        if claude and claude_failures >= 3:
            if claude_failures == 3:
                print("  Claude failed 3 times in a row; using VADER for the rest of this run")
                claude_failures += 1
            h["score"] = round(domain_adjust(text, base), 4)
            h["scored_by"] = "vader"
        elif claude:
            errors: list = []
            result = _score_one_claude(claude, text, on_error=errors.append)
            claude_failures = claude_failures + 1 if errors else 0
            if result is not None:
                h["score"] = round(result["sentiment"], 4)
                h["about_ai"] = result["about_ai"]
                h["rationale"] = result["rationale"]
                h["scored_by"] = result["model"]
            else:
                h["score"] = round(domain_adjust(text, base), 4)
                h["scored_by"] = "vader"
            if (i + 1) % 10 == 0:
                print(f"  Scored {i + 1}/{len(headlines)}...")
        else:
            h["score"] = round(domain_adjust(text, base), 4)
            h["scored_by"] = "vader"

    return headlines


# ---------------------------------------------------------------------------
# Aggregation
# ---------------------------------------------------------------------------

def aggregate_daily(headlines: list[dict]) -> dict:
    by_day: dict[str, list[dict]] = {}
    for h in headlines:
        if h["source"] not in RSS_FEEDS:
            continue  # retired source
        if h.get("about_ai") is False:
            continue  # keyword match, but Claude judged AI incidental
        by_day.setdefault(h["date"], []).append(h)

    daily = {}
    for date, day_headlines in sorted(by_day.items()):
        scores = [h["score"] for h in day_headlines]
        pos = sum(1 for s in scores if s > 0.05)
        neg = sum(1 for s in scores if s < -0.05)
        neu = len(scores) - pos - neg
        sources = sorted(set(h["source"] for h in day_headlines))

        by_source: dict[str, list[float]] = {}
        for h in day_headlines:
            by_source.setdefault(h["source"], []).append(h["score"])
        source_stats = {}
        for src, src_scores in by_source.items():
            source_stats[src] = {
                "mean": round(mean(src_scores), 4),
                "count": len(src_scores),
            }

        daily[date] = {
            "mean": round(mean(scores), 4),
            "count": len(scores),
            "pos": pos,
            "neg": neg,
            "neu": neu,
            "sources": sources,
            "by_source": source_stats,
        }
    return daily


# ---------------------------------------------------------------------------
# Supabase writes
# ---------------------------------------------------------------------------

def upsert_headlines(sb, headlines: list[dict]) -> int:
    """Upsert headlines to Supabase. Returns count of rows upserted."""
    if not headlines:
        return 0

    batch_size = 500
    total = 0

    for i in range(0, len(headlines), batch_size):
        batch = headlines[i : i + batch_size]
        rows = [
            {
                "title": h["title"],
                "summary": h.get("summary", ""),
                "url": h.get("url", ""),
                "source": h["source"],
                "date": h["date"],
                "timestamp": h["timestamp"],
                "score_raw": h.get("score_raw", h["score"]),
                "score": h["score"],
                "scored_by": h.get("scored_by"),
                "about_ai": h.get("about_ai"),
                "rationale": h.get("rationale"),
            }
            for h in batch
        ]
        # Insert-only. Feeds re-surface items older than the dedup window, and
        # an existing row's score, about_ai and rationale must not be replaced
        # by a later run (least of all one that fell back to VADER).
        result = sb.table("headlines").upsert(
            rows, on_conflict="title_normalized,source,date", ignore_duplicates=True
        ).execute()
        total += len(result.data) if result.data else 0

    return total


def upsert_daily_scores(sb, daily: dict) -> int:
    """Upsert daily score aggregates to Supabase. Returns count of rows upserted."""
    rows = [
        {
            "date": date,
            "mean": scores["mean"],
            "count": scores["count"],
            "pos": scores["pos"],
            "neg": scores["neg"],
            "neu": scores["neu"],
            "sources": scores.get("sources", []),
            "by_source": scores.get("by_source", {}),
        }
        for date, scores in daily.items()
    ]
    result = sb.table("daily_scores").upsert(rows, on_conflict="date").execute()
    return len(result.data) if result.data else 0


def load_existing_titles(sb) -> set[str]:
    """Load normalized titles from recent headlines for dedup. Returns the same
    form that `normalize_text` produces, so callers should normalize before
    lookup. Scoped to DEDUP_LOOKBACK_DAYS so the query doesn't grow with the
    table; older titles can't resurface from a ~1-week RSS window."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=DEDUP_LOOKBACK_DAYS)).strftime("%Y-%m-%d")
    titles = set()
    # Paginate through recent headlines (1000 at a time)
    offset = 0
    page_size = 1000
    while True:
        result = (
            sb.table("headlines")
            .select("title_normalized")
            .gte("date", cutoff)
            .range(offset, offset + page_size - 1)
            .execute()
        )
        if not result.data:
            break
        for row in result.data:
            titles.add(row["title_normalized"])
        if len(result.data) < page_size:
            break
        offset += page_size
    return titles


def load_existing_urls(sb) -> dict[tuple[str, str], list[str]]:
    """Recent stored articles as {(source, normalize_url): [dates]}, for
    is_url_duplicate. Same lookback as the title dedup."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=DEDUP_LOOKBACK_DAYS)).strftime("%Y-%m-%d")
    known: dict[tuple[str, str], list[str]] = {}
    offset = 0
    page_size = 1000
    while True:
        result = (
            sb.table("headlines")
            .select("id,source,url,date")
            .gte("date", cutoff)
            .order("id")
            .range(offset, offset + page_size - 1)
            .execute()
        )
        for row in result.data or []:
            remember_url(row, known)
        if len(result.data or []) < page_size:
            break
        offset += page_size
    return known


def find_stale_feeds(
    entry_counts: dict[str, int],
    newest: dict[str, datetime],
    now: datetime,
) -> list[str]:
    """Feeds that returned entries but whose newest is older than
    FEED_STALE_HOURS. Zero-entry feeds are handled by the consecutive-run
    counter; feeds with no parseable dates can't be judged and are skipped."""
    cutoff = now - timedelta(hours=FEED_STALE_HOURS)
    return sorted(
        s for s in RSS_FEEDS
        if entry_counts.get(s, 0) > 0 and s in newest and newest[s] < cutoff
    )


def record_feed_health(
    sb,
    entry_counts: dict[str, int],
    newest: dict[str, datetime],
    stale: list[str],
) -> list[str]:
    """Track consecutive failing runs per feed in the feed_health table, where
    failing = zero entries OR newest entry older than FEED_STALE_HOURS.
    Returns sources dark for >= FEED_DARK_THRESHOLD consecutive runs.

    Degrades to a warning if the table doesn't exist yet (migration 005), so
    ingestion never fails on the health check itself. The last_entry_at
    column (migration 006) is optional: if it's missing the upsert is retried
    without it."""
    now = datetime.now(timezone.utc).isoformat()
    try:
        existing = {
            r["source"]: r
            for r in (sb.table("feed_health").select("*").execute().data or [])
        }
        rows = []
        for source in RSS_FEEDS:
            last_entry = newest.get(source)
            last_entry_at = (
                last_entry.isoformat() if last_entry
                else existing.get(source, {}).get("last_entry_at")
            )
            healthy = entry_counts.get(source, 0) > 0 and source not in stale
            prev = existing.get(source, {})
            rows.append({
                "source": source,
                "last_ok": now if healthy else prev.get("last_ok"),
                "last_entry_at": last_entry_at,
                "consecutive_failures": (
                    0 if healthy else (prev.get("consecutive_failures") or 0) + 1
                ),
                "updated_at": now,
            })
        try:
            sb.table("feed_health").upsert(rows, on_conflict="source").execute()
        except Exception as e:
            if "last_entry_at" not in str(e):
                raise
            print(
                "Warning: feed_health.last_entry_at missing; apply "
                "scripts/migrations/006_feed_health_last_entry.sql."
            )
            slim = [{k: v for k, v in r.items() if k != "last_entry_at"} for r in rows]
            sb.table("feed_health").upsert(slim, on_conflict="source").execute()
        return sorted(
            r["source"] for r in rows
            if r["consecutive_failures"] >= FEED_DARK_THRESHOLD
        )
    except Exception as e:
        print(
            f"Warning: feed_health tracking unavailable ({e}). "
            "Apply scripts/migrations/005_feed_health.sql in the Supabase SQL editor."
        )
        return []


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def reaggregate_dates(sb, dates: set[str]) -> int:
    """Recompute daily_scores for the given dates by fetching their headlines
    from Supabase. Scoped to avoid full-table rebuilds on every ingest run."""
    if not dates:
        return 0
    # Chunk the date list (a full-history rescore touches hundreds of dates,
    # too many for one query string) and paginate each chunk: PostgREST caps
    # a response at 1000 rows, which a handful of busy days can exceed.
    day_rows: list[dict] = []
    page_size = 1000
    ordered = sorted(dates)
    for i in range(0, len(ordered), 60):
        chunk = ordered[i : i + 60]
        fetched = 0
        while True:
            result = (
                sb.table("headlines")
                .select("date,source,score,about_ai")
                .in_("date", chunk)
                .order("id")
                .range(fetched, fetched + page_size - 1)
                .execute()
            )
            page = result.data or []
            day_rows.extend(page)
            fetched += len(page)
            if len(page) < page_size:
                break
    daily = aggregate_daily(day_rows)
    return upsert_daily_scores(sb, daily)


def main():
    sb = get_supabase()

    existing_titles = load_existing_titles(sb)
    print(f"Recent headlines loaded for dedup (last {DEDUP_LOOKBACK_DAYS}d): {len(existing_titles)}")

    new_headlines, entry_counts, newest = fetch_headlines()
    zero_entry = sorted(s for s, c in entry_counts.items() if c == 0)
    if zero_entry:
        print(f"Feeds with zero entries this run: {', '.join(zero_entry)}")
    stale = find_stale_feeds(entry_counts, newest, datetime.now(timezone.utc))
    for source in stale:
        print(
            f"Feed stale: {source} newest entry {newest[source].isoformat()} "
            f"(> {FEED_STALE_HOURS}h old)"
        )

    new_headlines = [h for h in new_headlines if h["title"] not in existing_titles]

    # Same article under an edited headline (stored, or earlier in this run).
    known_urls = load_existing_urls(sb)
    kept = []
    for h in new_headlines:
        if is_url_duplicate(h, known_urls):
            continue
        remember_url(h, known_urls)
        kept.append(h)
    if len(kept) < len(new_headlines):
        print(f"Skipped {len(new_headlines) - len(kept)} edited headline(s) of articles already stored")
    new_headlines = kept

    dates_touched: set[str] = {h["date"] for h in new_headlines}

    vader_fallbacks = 0
    if new_headlines:
        scored = score_headlines(new_headlines)
        if _get_claude_client() is not None:
            vader_fallbacks = sum(h["scored_by"] == "vader" for h in scored)
        count = upsert_headlines(sb, scored)
        print(f"Added {count} new headlines to Supabase")
    else:
        print("No new headlines found")

    if dates_touched:
        print(f"Re-aggregating {len(dates_touched)} date(s): {sorted(dates_touched)}")
        count = reaggregate_dates(sb, dates_touched)
        print(f"Updated {count} daily score entries in Supabase")
    else:
        print("No dates changed — skipping re-aggregation")

    # Last, after all writes: a dark feed fails the run so the workflow's
    # ingestion-failure issue fires, but never blocks the data itself.
    dark_feeds = record_feed_health(sb, entry_counts, newest, stale)
    feed_problems = []
    if dark_feeds:
        feed_problems.append(
            f"dark (zero entries) for >= {FEED_DARK_THRESHOLD} consecutive runs "
            f"(~2 days): {', '.join(dark_feeds)}"
        )
    # Stale feeds alert immediately: the newest-entry age already spans the
    # window, so there's no point also waiting on the run counter.
    stale_only = [s for s in stale if s not in dark_feeds]
    if stale_only:
        feed_problems.append(
            f"stale (newest entry > {FEED_STALE_HOURS}h old): {', '.join(stale_only)}"
        )
    problems = []
    if feed_problems:
        problems.append(
            "feed health — " + "; ".join(feed_problems)
            + ". Check their RSS URLs in data/sources.json"
        )
    # Claude failing for most of a run means a spent credit balance, a revoked
    # key or a rejected request, not a flaky call (the SDK already retries
    # those). The headlines were saved with VADER scores; say so loudly
    # instead of letting the index drift onto the fallback scorer.
    if vader_fallbacks >= 3 and vader_fallbacks * 2 > len(new_headlines):
        problems.append(
            f"scoring — Claude failed for {vader_fallbacks} of {len(new_headlines)} "
            "headlines, which were saved with VADER scores. Check the API key and "
            "credit balance, then run scripts/rescore.py --apply"
        )
    if problems:
        raise SystemExit("ALERT: " + "; ".join(problems) + ".")


if __name__ == "__main__":
    main()
