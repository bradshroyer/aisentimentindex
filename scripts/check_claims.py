#!/usr/bin/env python3
"""Check the numbers the launch copy leans on against the public data.

Reads only public data — the live JSON API and the committed export — and
prints a Markdown report to stdout. No secrets, no database, nothing written
unless you pass --out.

    python3 scripts/check_claims.py                    # report to stdout
    python3 scripts/check_claims.py --out /tmp/c.md    # also save it
    python3 scripts/check_claims.py --as-of 2026-12-02 # pin "today" (UTC)

Sources:
  https://sentimentindex.ai/api/v1/daily    the published daily series
  https://sentimentindex.ai/api/v1/outlets  the leaderboard windows
  data/export/headlines.csv                 every scored headline
  data/export/daily_scores.json             the weekly snapshot of daily_scores

Collection eras. The headlines come from two collection methods, told apart
by the `timestamp` column:
  - backfill: a one-off NewsAPI.ai (Event Registry) keyword search over each
    outlet's whole domain. `timestamp` is the article's publish time from that
    API, which has whole-second precision ("2025-06-01T14:03:22+00:00").
  - rss: the live RSS ingest. `timestamp` is the ingest time from Python's
    datetime.now(), which carries microseconds ("...T17:47:11.565046+00:00").
    (Postgres drops trailing zeros, so 4-6 fractional digits all mean RSS.)
The rule is: no fractional seconds -> backfill, otherwise rss.

Weightings, named everywhere they are used:
  - headline-weighted: every headline counts once (what the chart, the
    monthly recaps and the leaderboard show; lib/recaps.ts aggregate()).
  - day-averaged: every day counts once (mean of the daily means).
  - equal-weight by outlet: every outlet counts once (mean of the outlets'
    headline-weighted means; outlets with fewer than 10 headlines in the
    period are left out). Same definition as lib/stats.ts.

Python 3.9+, standard library only.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import random
import re
import sys
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

REPO = Path(__file__).resolve().parent.parent
DEFAULT_EXPORT = REPO / "data" / "export"
DEFAULT_API = "https://sentimentindex.ai"

# Whole-second timestamp = NewsAPI.ai publish time = backfill row.
BACKFILL_TS = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\+00:00|Z)$")

# Same threshold as lib/stats.ts EQUAL_WEIGHT_MIN_HEADLINES (and
# MIN_HEADLINES_FOR_MONTH_SOURCE in lib/recaps.ts).
EQUAL_WEIGHT_MIN = 10

BOOTSTRAP_REPS = 2000

MINUS = "−"


# ── formatting ──

def r2(x: float, digits: int = 2) -> Decimal:
    """Half-up rounding like lib/format.ts (Python's round() is half-even)."""
    q = Decimal(1).scaleb(-digits)
    return Decimal(repr(x)).quantize(q, rounding=ROUND_HALF_UP)


def fs(x: Optional[float], digits: int = 2) -> str:
    """'+0.34' / '−0.12', sign taken after rounding (formatScore)."""
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "n/a"
    v = r2(x, digits)
    return ("+" if v >= 0 else MINUS) + str(abs(v))


def fd(x: float, digits: int = 2) -> str:
    """Signed delta."""
    return fs(x, digits)


def pct(n: float, d: float, digits: int = 1) -> str:
    if d == 0:
        return "n/a"
    return f"{r2(100.0 * n / d, digits)}%"


def table(headers: List[str], rows: Iterable[Iterable[object]]) -> str:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    for row in rows:
        out.append("| " + " | ".join(str(c) for c in row) + " |")
    return "\n".join(out)


# ── loading ──

def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "check-claims/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf-8"))


def collection(ts: str) -> str:
    return "backfill" if BACKFILL_TS.match(ts) else "rss"


def load_headlines(path: Path) -> List[dict]:
    csv.field_size_limit(10**9)
    rows = []
    with open(path, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            about = r["about_ai"]
            rows.append({
                "date": r["date"],
                "source": r["source"],
                "score": float(r["score"]),
                "about_ai": None if about == "" else about == "True",
                "timestamp": r["timestamp"],
                "url": r["url"] or "",
                "summary_len": len(r["summary"] or ""),
                "collection": collection(r["timestamp"]),
            })
    return rows


def load_export_daily(path: Path) -> Dict[str, dict]:
    with open(path, encoding="utf-8") as f:
        return {d["date"]: d for d in json.load(f)}


# ── aggregation (mirrors lib/recaps.ts aggregate + lib/stats.ts) ──

class Agg:
    """Headline-weighted aggregate of daily rows or of raw headlines."""

    def __init__(self) -> None:
        self.weighted = 0.0
        self.count = 0
        self.day_means: List[float] = []
        self.src: Dict[str, List[float]] = defaultdict(lambda: [0.0, 0])

    def add_day(self, d: dict) -> None:
        if d["count"] == 0:
            return
        self.weighted += d["mean"] * d["count"]
        self.count += d["count"]
        self.day_means.append(d["mean"])
        for s, st in (d.get("by_source") or {}).items():
            if not st or st["count"] == 0:
                continue
            a = self.src[s]
            a[0] += st["mean"] * st["count"]
            a[1] += st["count"]

    def add_headline(self, h: dict) -> None:
        self.weighted += h["score"]
        self.count += 1
        a = self.src[h["source"]]
        a[0] += h["score"]
        a[1] += 1

    @property
    def mean(self) -> Optional[float]:
        return self.weighted / self.count if self.count else None

    @property
    def day_avg(self) -> Optional[float]:
        return sum(self.day_means) / len(self.day_means) if self.day_means else None

    def by_source(self) -> Dict[str, Tuple[float, int]]:
        return {s: (a[0] / a[1], int(a[1])) for s, a in self.src.items() if a[1] > 0}

    def equal_weight(self, min_count: int = EQUAL_WEIGHT_MIN) -> Optional[float]:
        means = [m for m, n in self.by_source().values() if n >= min_count]
        return sum(means) / len(means) if means else None


def agg_days(days: Iterable[dict]) -> Agg:
    a = Agg()
    for d in days:
        a.add_day(d)
    return a


def agg_rows(rows: Iterable[dict]) -> Agg:
    a = Agg()
    for h in rows:
        a.add_headline(h)
    return a


def between(items: Iterable[dict], lo: str, hi: str) -> List[dict]:
    return [x for x in items if lo <= x["date"] <= hi]


def add_days(d: str, n: int) -> str:
    return (date.fromisoformat(d) + timedelta(days=n)).isoformat()


def md(d: str) -> str:
    """'2026-04-22' -> 'Apr 22'"""
    return date.fromisoformat(d).strftime("%b ") + str(int(d[8:]))


def month_end(month: str) -> str:
    y, m = int(month[:4]), int(month[5:7])
    nxt = date(y + (m == 12), 1 if m == 12 else m + 1, 1)
    return (nxt - timedelta(days=1)).isoformat()


# ── report ──

class Report:
    def __init__(self) -> None:
        self.parts: List[str] = []
        self.verdicts: List[Tuple[str, str, str, str]] = []

    def h(self, text: str, level: int = 2) -> None:
        self.parts.append("#" * level + " " + text)

    def p(self, text: str) -> None:
        self.parts.append(text)

    def claim(self, claim: str, source: str, verdict: str, finding: str) -> None:
        self.verdicts.append((claim, source, verdict, finding))
        self.parts.append(f"**{verdict}** — {claim} _(claimed in {source})_  \n{finding}")

    def render(self) -> str:
        return "\n\n".join(self.parts) + "\n"


def num_verdict(claimed: float, actual: Optional[float]) -> str:
    if actual is None:
        return "FALSE"
    return "CONFIRMED" if r2(actual) == r2(claimed) else "CHANGED"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--api", default=DEFAULT_API, help="site origin (default: %(default)s)")
    ap.add_argument("--export", default=str(DEFAULT_EXPORT), help="data/export directory")
    ap.add_argument("--as-of", help="treat this UTC date as today (YYYY-MM-DD)")
    ap.add_argument("--out", help="also write the report to this path")
    args = ap.parse_args()

    today = args.as_of or datetime.now(timezone.utc).date().isoformat()
    export = Path(args.export)

    daily_doc = fetch_json(args.api.rstrip("/") + "/api/v1/daily")
    outlets_doc = fetch_json(args.api.rstrip("/") + "/api/v1/outlets")
    api_days: List[dict] = sorted(daily_doc["data"], key=lambda d: d["date"])
    complete = [d for d in api_days if d["date"] < today]
    last_complete = complete[-1]["date"]
    rows = load_headlines(export / "headlines.csv")
    exp_daily = load_export_daily(export / "daily_scores.json")
    on_topic = [h for h in rows if h["about_ai"] is not False]
    bf = [h for h in on_topic if h["collection"] == "backfill"]
    rss = [h for h in on_topic if h["collection"] == "rss"]
    actives = sorted({s for d in api_days for s in d.get("by_source", {})})

    rep = Report()
    rep.h("check_claims.py output", 1)
    rep.p(
        f"Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')} UTC. "
        f"\"Today\" (UTC) = {today}; last complete day = **{last_complete}**. "
        f"API: {len(api_days)} days, {api_days[0]['date']} → {api_days[-1]['date']} "
        f"(generated_at {daily_doc.get('generated_at')}). "
        f"Export: {len(rows):,} headline rows ({len(on_topic):,} on-topic), "
        f"{len(exp_daily)} daily rows, last export date {max(exp_daily)}. "
        "Everything below excludes the in-progress UTC day unless it says otherwise."
    )

    # ── 0. Data integrity ──
    rep.h("0. Data integrity")
    diffs = []
    for d in api_days:
        e = exp_daily.get(d["date"])
        if e:
            diffs.append((abs(e["mean"] - d["mean"]), e["count"] != d["count"], d["date"]))
    changed = [x for x in diffs if x[0] >= 0.005 or x[1]]
    by_day_csv: Dict[str, Agg] = defaultdict(Agg)
    for h in on_topic:
        by_day_csv[h["date"]].add_headline(h)
    csv_vs_exp = []
    for dt, e in exp_daily.items():
        a = by_day_csv.get(dt)
        if a is None:
            csv_vs_exp.append((dt, "missing"))
        # 1e-4 slack: Python's aggregate rounds half-even to 4 dp.
        elif a.count != e["count"] or abs(a.mean - e["mean"]) > 0.000101:
            csv_vs_exp.append((dt, f"csv {a.count}/{fs(a.mean, 4)} vs daily {e['count']}/{fs(e['mean'], 4)}"))
    rep.p(
        f"- API vs export `daily_scores.json`: {len(diffs)} shared dates; "
        f"{len(changed)} differ by ≥0.005 in mean or in count "
        f"({', '.join(x[2] for x in changed[:6]) or 'none'}{' …' if len(changed) > 6 else ''}). "
        "Days after the export snapshot can still move as late headlines arrive.\n"
        f"- Export headlines (on-topic, re-aggregated here) vs export `daily_scores.json`: "
        f"{len(exp_daily) - len(csv_vs_exp)} of {len(exp_daily)} dates match exactly on count and 4-dp mean"
        + (f"; mismatches: {', '.join(f'{a} ({b})' for a, b in csv_vs_exp[:5])}" if csv_vs_exp else "")
        + ".\n"
        f"- Active outlets in the API's by_source: {len(actives)} ({', '.join(actives)})."
    )

    # ── 1. Collection eras ──
    rep.h("1. Collection eras")
    first_rss = min((h for h in rows if h["collection"] == "rss"), key=lambda h: h["timestamp"])
    last_bf = max((h for h in rows if h["collection"] == "backfill"), key=lambda h: h["timestamp"])
    bf_all = [h for h in rows if h["collection"] == "backfill"]
    rss_all = [h for h in rows if h["collection"] == "rss"]
    bf_ts_date_mismatch = sum(1 for h in bf_all if h["timestamp"][:10] != h["date"])
    bf_long = sum(1 for h in bf_all if h["summary_len"] >= 480)
    rss_long = sum(1 for h in rss_all if h["summary_len"] >= 480)
    rss_dates = sorted({h["date"] for h in rss})
    bf_dates = sorted({h["date"] for h in bf})
    overlap_dates = sorted(set(rss_dates) & set(bf_dates))
    rep.p(
        "**Rule:** a `timestamp` with whole seconds (`2025-06-01T14:03:22+00:00`) is a backfill row; "
        "one with fractional seconds (`2026-03-25T17:47:11.565046+00:00`) is an RSS row.\n\n"
        "Supporting evidence from the export:\n"
        f"- Backfill rows: {len(bf_all):,}; their timestamp's date equals `date` on "
        f"{len(bf_all) - bf_ts_date_mismatch:,} of {len(bf_all):,} (it is the publish time). "
        f"{pct(bf_long, len(bf_all))} have a ≥480-character summary (the backfill stored the first 500 characters of the article body).\n"
        f"- RSS rows: {len(rss_all):,}; {pct(rss_long, len(rss_all))} have a ≥480-character summary (RSS stores the feed's description).\n"
        f"- First RSS ingest: `{first_rss['timestamp']}` ({first_rss['source']}). "
        f"Last backfill row: `{last_bf['timestamp']}` (date {last_bf['date']}).\n"
        f"- On-topic rows: backfill {len(bf):,} ({pct(len(bf), len(on_topic))}), RSS {len(rss):,}; "
        f"all rows: backfill {len(bf_all):,}, RSS {len(rss_all):,}.\n"
        f"- Days with on-topic rows from both methods: {len(overlap_dates)} "
        f"({overlap_dates[0] if overlap_dates else '-'} → {overlap_dates[-1] if overlap_dates else '-'}); "
        f"RSS rows dated before the first ingest: "
        f"{sum(1 for h in rss_all if h['date'] < first_rss['timestamp'][:10])} (old items still in a feed)."
    )
    months = sorted({h["date"][:7] for h in rows})
    mrows = []
    for m in months:
        b_all = sum(1 for h in bf_all if h["date"][:7] == m)
        r_all = sum(1 for h in rss_all if h["date"][:7] == m)
        b_on = sum(1 for h in bf if h["date"][:7] == m)
        r_on = sum(1 for h in rss if h["date"][:7] == m)
        mrows.append((m, f"{b_on:,}", f"{r_on:,}", pct(b_on, b_on + r_on, 0), f"{b_all:,}", f"{r_all:,}"))
    rep.p(table(["month", "backfill (on-topic)", "RSS (on-topic)", "backfill share", "backfill (all rows)", "RSS (all rows)"], mrows))

    rep.claim(
        "There is no backfill / \"No backfill.\"", "/methodology, data/export/README.md",
        "FALSE",
        f"{len(bf):,} of {len(on_topic):,} on-topic headlines ({pct(len(bf), len(on_topic))}) came from the NewsAPI.ai backfill, "
        f"covering {bf_dates[0]} → {bf_dates[-1]}. Every on-topic headline dated before "
        f"{first_rss['timestamp'][:10]} except {sum(1 for h in rss if h['date'] < first_rss['timestamp'][:10])} is backfill.",
    )
    rep.claim(
        "About 17.6k of the ~31k rows are backfill", "growth-plan §1",
        "CONFIRMED" if abs(len(bf) - 17600) < 150 and abs(len(on_topic) - 31000) < 500 else "CHANGED",
        f"On-topic: {len(bf):,} backfill of {len(on_topic):,}. All rows incl. off-topic: {len(bf_all):,} of {len(rows):,}.",
    )

    # ── 2. Overlap comparison ──
    rep.h("2. Backfill vs RSS on the overlap days")
    ov_lo, ov_hi = overlap_dates[0], overlap_dates[-1]
    bf_ov = between(bf, ov_lo, ov_hi)
    rss_ov = between(rss, ov_lo, ov_hi)
    a_bf, a_rss = agg_rows(bf_ov), agg_rows(rss_ov)
    rep.p(
        f"Window {ov_lo} → {ov_hi}. Unmatched pooled means (headline-weighted): "
        f"backfill {fs(a_bf.mean)} (n={a_bf.count:,}), RSS {fs(a_rss.mean)} (n={a_rss.count:,}). "
        "The two sets never contain the same headline: the table is unique on (normalized title, outlet, date), "
        "so whichever method stored a story first kept it."
    )
    plan_lo, plan_hi = "2026-03-08", "2026-04-22"
    p_bf, p_rss = agg_rows(between(bf, plan_lo, plan_hi)), agg_rows(between(rss, plan_lo, plan_hi))
    rep.claim(
        "On the overlap days (Mar 8 – Apr 22, 2026) backfill averaged about +0.04 and RSS about +0.11",
        "growth-plan §1",
        "CONFIRMED" if r2(p_bf.mean) == r2(0.04) and r2(p_rss.mean) == r2(0.11) else "CHANGED",
        f"Unmatched, headline-weighted, {plan_lo} → {plan_hi}: backfill {fs(p_bf.mean)} (n={p_bf.count:,}), "
        f"RSS {fs(p_rss.mean)} (n={p_rss.count:,}). The matched comparison below is the one to quote.",
    )

    cells: Dict[Tuple[str, str], Dict[str, List[float]]] = defaultdict(lambda: {"backfill": [], "rss": []})
    for h in bf_ov + rss_ov:
        cells[(h["source"], h["date"])][h["collection"]].append(h["score"])
    matched = {k: v for k, v in cells.items() if v["backfill"] and v["rss"]}
    # One entry per outlet-day: (outlet, RSS mean − backfill mean, stratum weight).
    # The weight nb·nr/(nb+nr) is the usual one for a stratified difference in
    # means: it leans on cells where both sides have several headlines.
    cell_list = []
    for (s, _), v in sorted(matched.items()):
        nb, nr = len(v["backfill"]), len(v["rss"])
        cell_list.append((s, sum(v["rss"]) / nr - sum(v["backfill"]) / nb, nb * nr / (nb + nr), nb, nr))
    n_cells = len(cell_list)

    def strat(cs: List[tuple]) -> float:
        return sum(c[1] * c[2] for c in cs) / sum(c[2] for c in cs)

    def plain(cs: List[tuple]) -> float:
        return sum(c[1] for c in cs) / len(cs)

    rng = random.Random(1)
    boots_s, boots_p = [], []
    for _ in range(BOOTSTRAP_REPS):
        sample = [cell_list[rng.randrange(n_cells)] for _ in range(n_cells)]
        boots_s.append(strat(sample))
        boots_p.append(plain(sample))
    boots_s.sort()
    boots_p.sort()

    def ci(b: List[float]) -> str:
        return f"{fd(b[int(0.025 * len(b))], 3)} to {fd(b[int(0.975 * len(b)) - 1], 3)}"

    seam = strat(cell_list)
    m_bf = agg_rows({"score": x, "source": k[0]} for k, v in matched.items() for x in v["backfill"])
    m_rss = agg_rows({"score": x, "source": k[0]} for k, v in matched.items() for x in v["rss"])
    rep.p(
        f"**Matched by outlet and day** ({n_cells} outlet-days that have at least one headline from each method; "
        f"{m_bf.count:,} backfill and {m_rss.count:,} RSS headlines). Differences are RSS − backfill; "
        f"95% intervals from a {BOOTSTRAP_REPS:,}-draw bootstrap over outlet-days:\n"
        f"- **Stratified by outlet-day** (cells weighted nb·nr/(nb+nr)): **{fd(seam, 3)}** ({ci(boots_s)}). "
        "This is the figure to quote.\n"
        f"- Each outlet-day weighted equally: {fd(plain(cell_list), 3)} ({ci(boots_p)}).\n"
        f"- Pooled over the matched cells, headline-weighted: backfill {fs(m_bf.mean, 3)}, RSS {fs(m_rss.mean, 3)} "
        f"(gap {fd(m_rss.mean - m_bf.mean, 3)}). Across the matched cells the RSS side "
        "holds proportionally more Bloomberg (which reads positive), so this pooled gap mixes outlet weight into "
        "the method effect; don't quote it as the method effect."
    )
    per_src: Dict[str, List[tuple]] = defaultdict(list)
    for c in cell_list:
        per_src[c[0]].append(c)
    seam_gap = {s: strat(cs) for s, cs in per_src.items()}
    share_bf = Counter(h["source"] for h in bf_ov)
    share_rss = Counter(h["source"] for h in rss_ov)
    rep.p(table(
        ["outlet", "matched outlet-days", "backfill n", "RSS n", "RSS − backfill (stratified)",
         "share of backfill rows in window", "share of RSS rows in window"],
        [(s, len(per_src[s]), sum(c[3] for c in per_src[s]), sum(c[4] for c in per_src[s]), fd(seam_gap[s]),
          pct(share_bf[s], a_bf.count, 0), pct(share_rss[s], a_rss.count, 0))
         for s in sorted(per_src, key=lambda s: -len(per_src[s]))],
    ))
    rep.p(
        "Why the methods differ: the backfill searched each outlet's whole domain for AI keywords "
        "(nytimes.com, bbc.com, bloomberg.com, npr.org …) and scored the title plus the first 500 characters "
        "of the body; RSS reads each outlet's technology-section feed and scores the title plus the feed's short "
        "description. So both the selection of stories and the text the scorer sees differ. "
        "The matched comparison holds outlet and day fixed but cannot separate those two effects."
    )

    # ── 3. 2025 vs 2026 ──
    rep.h("3. 2025 vs 2026")
    y25 = agg_days(between(complete, "2025-01-01", "2025-12-31"))
    y26 = agg_days(between(complete, "2026-01-01", "2026-12-31"))
    rep.p(table(
        ["period", "headlines", "days", "headline-weighted", "day-averaged", "equal-weight by outlet"],
        [
            ("2025", f"{y25.count:,}", len(y25.day_means), fs(y25.mean, 3), fs(y25.day_avg, 3), fs(y25.equal_weight(), 3)),
            (f"2026 (to {last_complete})", f"{y26.count:,}", len(y26.day_means), fs(y26.mean, 3), fs(y26.day_avg, 3), fs(y26.equal_weight(), 3)),
            ("change", "", "", fd(y26.mean - y25.mean, 3), fd(y26.day_avg - y25.day_avg, 3), fd(y26.equal_weight() - y25.equal_weight(), 3)),
        ],
    ))
    v_hw = "CONFIRMED" if r2(y25.mean, 3) == r2(0.143, 3) and r2(y26.mean, 3) == r2(0.059, 3) else "CHANGED"
    rep.claim("2025 → 2026, headline-weighted: +0.143 → +0.059", "growth-plan §4.1 A2", v_hw,
              f"Live: {fs(y25.mean, 3)} → {fs(y26.mean, 3)} (2026 through {last_complete}).")
    v_da = "CONFIRMED" if r2(y25.day_avg, 3) == r2(0.108, 3) and r2(y26.day_avg, 3) == r2(0.023, 3) else "CHANGED"
    rep.claim("2025 → 2026, day-averaged: +0.108 → +0.023", "growth-plan §4.1 A2", v_da,
              f"Live: {fs(y25.day_avg, 3)} → {fs(y26.day_avg, 3)}.")

    # by collection method (headline level, from the export)
    b25 = agg_rows(between(bf, "2025-01-01", "2025-12-31"))
    b26 = agg_rows(between(bf, "2026-01-01", "2026-12-31"))
    r26 = agg_rows(between(rss, "2026-01-01", last_complete))
    r26_pure = agg_rows(between(rss, add_days(bf_dates[-1], 1), last_complete))
    b25_same = agg_rows(between(bf, "2025-01-01", "2025" + bf_dates[-1][4:]))
    rep.p(
        "By collection method (export headlines, headline-weighted):\n\n" + table(
            ["slice", "headlines", "headline-weighted", "equal-weight by outlet"],
            [
                ("2025, backfill (all of 2025)", f"{b25.count:,}", fs(b25.mean, 3), fs(b25.equal_weight(), 3)),
                (f"2026, backfill (2026-01-01 → {bf_dates[-1]})", f"{b26.count:,}", fs(b26.mean, 3), fs(b26.equal_weight(), 3)),
                (f"2026, RSS (→ {last_complete})", f"{r26.count:,}", fs(r26.mean, 3), fs(r26.equal_weight(), 3)),
                (f"2026, RSS only days ({add_days(bf_dates[-1], 1)} → {last_complete})", f"{r26_pure.count:,}", fs(r26_pure.mean, 3), fs(r26_pure.equal_weight(), 3)),
            ],
        )
    )
    adj26 = (b26.mean * b26.count + (r26.mean - seam) * r26.count) / (b26.count + r26.count)
    rep.p(
        f"- Same method, backfill only: 2025 {fs(b25.mean, 3)} → Jan 1 – {md(bf_dates[-1])} 2026 {fs(b26.mean, 3)} "
        f"(**{fd(b26.mean - b25.mean, 3)}**). Same calendar window both years (Jan 1 – {md(bf_dates[-1])}): "
        f"{fs(b25_same.mean, 3)} → {fs(b26.mean, 3)} (**{fd(b26.mean - b25_same.mean, 3)}**); "
        f"equal-weight by outlet {fs(b25_same.equal_weight(), 3)} → {fs(b26.equal_weight(), 3)}.\n"
        f"- Seam direction: on matched outlet-days RSS reads {fd(seam, 3)} vs backfill (stratified; 95% interval "
        f"{ci(boots_s)}{', which includes zero' if boots_s[int(0.025 * len(boots_s))] <= 0 <= boots_s[int(0.975 * len(boots_s)) - 1] else ''}). "
        f"2026 is mostly RSS, so if the gap is real the method change pushes 2026 {'up' if seam > 0 else 'down'}: "
        f"it would {'hide part of' if seam > 0 else 'add to'} the decline, not {'create' if seam > 0 else 'hide'} it.\n"
        f"- Crude sensitivity: shifting every 2026 RSS headline by {fd(-seam, 3)} to put it in backfill terms gives "
        f"2026 ≈ {fs(adj26, 3)}, a 2025→2026 change of {fd(adj26 - b25.mean, 3)} instead of "
        f"{fd((b26.mean * b26.count + r26.mean * r26.count) / (b26.count + r26.count) - b25.mean, 3)}. "
        "This leans on a four-week overlap and a single average gap; treat it as a direction, not a measurement."
    )

    # ── 4. Half-years ──
    rep.h("4. Half-years")
    halves = [("2025 H1", "2025-01-01", "2025-06-30"), ("2025 H2", "2025-07-01", "2025-12-31"),
              ("2026 H1", "2026-01-01", "2026-06-30"), ("2026 H2 (to date)", "2026-07-01", last_complete)]
    hrows, hw = [], []
    for label, lo, hi in halves:
        a = agg_days(between(complete, lo, hi))
        nb = len(between(bf, lo, hi))
        nr = len(between(rss, lo, hi))
        hw.append(a.mean)
        hrows.append((label, f"{a.count:,}", fs(a.mean), fs(a.day_avg), fs(a.equal_weight()), pct(nb, nb + nr, 0)))
    rep.p(table(["half", "headlines", "headline-weighted", "day-averaged", "equal-weight by outlet", "backfill share"], hrows))
    claimed_h = [0.13, 0.08, 0.05, -0.00]
    ok = all(r2(a) == r2(c) for a, c in zip(hw, claimed_h))
    rep.claim(
        "The index has drifted down every half-year: +0.13 → +0.08 → +0.05 → −0.00",
        "docs/show-hn-draft.md, docs/distribution-kit.md (2026-11-25, Haiku-era scores)",
        "CONFIRMED" if ok else "CHANGED",
        "Live, headline-weighted: " + " → ".join(fs(x) for x in hw)
        + (". Still falls every half-year." if all(b < a for a, b in zip(hw, hw[1:])) else ". No longer falls every half-year.")
        + " 2025 H1–H2 are all backfill, 2026 H1 mixes both methods, 2026 H2 is all RSS — so the steps cross the seam.",
    )

    # ── 5. Per-outlet 2025 vs 2026 ──
    rep.h("5. \"All 13 outlets lower in 2026 than 2025\"")
    s25, s26 = y25.by_source(), y26.by_source()
    sb25 = b25.by_source()
    sb26 = b26.by_source()
    sr26 = r26_pure.by_source()
    rss_early = agg_days(between(complete, "2026-05-01", "2026-07-31")).by_source()
    rss_late = agg_days(between(complete, "2026-09-01", "2026-11-30")).by_source()
    orows = []
    lower_pub = lower_bf = lower_rss = lower_adj = n_bf = n_rss = n_adj = 0
    for s in sorted(s25, key=lambda s: s26.get(s, (0, 0))[0] - s25[s][0]):
        d_pub = s26[s][0] - s25[s][0] if s in s26 else None
        lower_pub += d_pub is not None and d_pub < 0
        d_bf = None
        if s in sb25 and s in sb26 and sb26[s][1] >= EQUAL_WEIGHT_MIN:
            d_bf = sb26[s][0] - sb25[s][0]
            n_bf += 1
            lower_bf += d_bf < 0
        d_rss = None
        if s in rss_early and s in rss_late:
            d_rss = rss_late[s][0] - rss_early[s][0]
            n_rss += 1
            lower_rss += d_rss < 0
        d_adj = None
        if s in sr26 and s in seam_gap and s in sb25:
            d_adj = (sr26[s][0] - seam_gap[s]) - sb25[s][0]
            n_adj += 1
            lower_adj += d_adj < 0
        orows.append((
            s, fs(s25[s][0]), fs(s26[s][0]) if s in s26 else "-", fd(d_pub) if d_pub is not None else "-",
            fd(d_bf) if d_bf is not None else "-", f"{sb26[s][1]}" if s in sb26 else "0",
            fd(seam_gap[s]) if s in seam_gap else "-",
            fd(d_adj) if d_adj is not None else "-",
            fd(d_rss, 3) if d_rss is not None else "-",
        ))
    rep.p(table(
        ["outlet", "2025", "2026", "change (published)", "change, backfill only (2025 → Jan–Apr 2026)",
         "2026 backfill n", "seam gap (RSS − backfill)", "change, seam-adjusted", "RSS era: May–Jul → Sep–Nov 2026"],
        orows,
    ))
    rep.p(
        f"- Published series (headline-weighted per outlet): {lower_pub} of {len(s25)} outlets lower in 2026.\n"
        f"- Backfill only, 2025 vs Jan–Apr 2026 (outlets with ≥{EQUAL_WEIGHT_MIN} 2026 backfill headlines): {lower_bf} of {n_bf} lower.\n"
        f"- Seam-adjusted (2026 RSS-only days minus that outlet's own overlap gap, vs 2025): {lower_adj} of {n_adj} lower. "
        "Per-outlet gaps rest on few outlet-days, so this column is noisy.\n"
        f"- Within the RSS era alone, May–Jul vs Sep–Nov 2026: {lower_rss} of {n_rss} lower."
    )
    rep.claim(
        "All 13 outlets were lower in 2026 than in 2025", "growth-plan §4.1 A2 (launch-copy candidate)",
        "CONFIRMED" if lower_pub == len(s25) == 13 else "CHANGED",
        f"Published: {lower_pub} of {len(s25)}. Same-method (backfill) check: {lower_bf} of {n_bf}. "
        f"RSS era only (May–Jul → Sep–Nov): {lower_rss} of {n_rss}.",
    )

    # ── 6. Monthly ──
    rep.h("6. Monthly series")
    by_month: Dict[str, List[dict]] = defaultdict(list)
    for d in api_days:
        by_month[d["date"][:7]].append(d)
    mon = []
    for m in sorted(by_month):
        days = by_month[m]
        a = agg_days(d for d in days if d["date"] < today)
        if a.count == 0:
            continue
        last = max(d["date"] for d in days if d["date"] < today)
        nb = sum(1 for h in bf if h["date"][:7] == m)
        nr = sum(1 for h in rss if h["date"][:7] == m)
        bl = a.by_source().get("Bloomberg", (0.0, 0))[1]
        mon.append({
            "month": m, "partial": last < month_end(m), "a": a, "backfill_share": nb / (nb + nr) if nb + nr else None,
            "bloomberg_share": bl / a.count,
        })
    rep.p(table(
        ["month", "headlines", "headline-weighted", "day-averaged", "equal-weight by outlet", "Bloomberg share", "backfill share"],
        [(m["month"] + (" (partial)" if m["partial"] else ""), f"{m['a'].count:,}", fs(m["a"].mean), fs(m["a"].day_avg),
          fs(m["a"].equal_weight()), pct(m["bloomberg_share"], 1, 0),
          pct(m["backfill_share"], 1, 0) if m["backfill_share"] is not None else "-") for m in mon],
    ))
    full = [m for m in mon if not m["partial"]]
    rss_months = [m for m in full if m["month"] >= "2026-05"]
    may = next((m for m in rss_months if m["month"] == "2026-05"), None)
    nov = next((m for m in rss_months if m["month"] == "2026-11"), None)
    neg_before_nov = [m["month"] for m in full if m["month"] < "2026-11" and m["a"].mean < 0]
    neg_rss_before = [m["month"] for m in rss_months if m["month"] < "2026-11" and m["a"].mean < 0]
    notes = []
    for label, key in [("headline-weighted", lambda a: a.mean), ("day-averaged", lambda a: a.day_avg),
                       ("equal-weight by outlet", lambda a: a.equal_weight())]:
        first = next((m["month"] for m in full if key(m["a"]) is not None and key(m["a"]) < 0), None)
        low = min(full, key=lambda m: key(m["a"]))
        notes.append(f"{label}: first negative month {first or 'none'}, lowest month {low['month']} ({fs(key(low['a']))})")
    weighting_note = "; ".join(notes)
    if may and nov:
        trend_ok = r2(may["a"].mean) == r2(0.14) and r2(nov["a"].mean) == r2(-0.02)
        first_neg = nov["a"].mean < 0 and not neg_before_nov
        verdict = "CONFIRMED" if trend_ok and first_neg else ("CHANGED" if nov["a"].mean < 0 else "FALSE")
        rep.claim(
            "RSS-era monthly trend: May +0.14 → Nov −0.02; November is the first net-negative month",
            "growth-plan §4.1 A2 / D9",
            verdict,
            f"Headline-weighted: May {fs(may['a'].mean)} → Nov {fs(nov['a'].mean)}. "
            f"Day-averaged: May {fs(may['a'].day_avg)} → Nov {fs(nov['a'].day_avg)}. "
            f"Equal-weight by outlet: May {fs(may['a'].equal_weight())} → Nov {fs(nov['a'].equal_weight())}. "
            f"Months with a negative headline-weighted mean before November: "
            f"{', '.join(neg_before_nov) or 'none'} (in the whole series), {', '.join(neg_rss_before) or 'none'} (RSS era). "
            f"Every month May–Nov is pure RSS (backfill share 0%). "
            f"The verdict holds for the headline-weighted index only — name the weighting: {weighting_note}.",
        )
        mono = all(b["a"].mean <= a["a"].mean for a, b in zip(rss_months, rss_months[1:]))
        rep.p(
            "RSS-era months, headline-weighted: "
            + " → ".join(f"{m['month'][5:]} {fs(m['a'].mean)}" for m in rss_months)
            + (". Falls every month." if mono else ". Not a straight line: it falls overall but not every month.")
        )

    # ── 7. Bloomberg ──
    rep.h("7. Bloomberg weighting")
    yrows = []
    for label, lo, hi in [("2025", "2025-01-01", "2025-12-31"), (f"2026 (to {last_complete})", "2026-01-01", last_complete)]:
        a = agg_days(between(complete, lo, hi))
        bl = a.by_source().get("Bloomberg", (0.0, 0))
        hs = between(on_topic, lo, hi)
        vids = [h for h in hs if h["source"] == "Bloomberg" and "/news/videos/" in h["url"]]
        no_bl = agg_rows(h for h in hs if h["source"] != "Bloomberg")
        no_vid = agg_rows(h for h in hs if not (h["source"] == "Bloomberg" and "/news/videos/" in h["url"]))
        yrows.append((label, f"{a.count:,}", pct(bl[1], a.count, 0), fs(bl[0]), pct(len(vids), len(hs), 0),
                      pct(len(vids), bl[1], 0), fs(a.mean, 3), fs(no_bl.mean, 3), fs(no_vid.mean, 3), fs(a.equal_weight(), 3)))
    rep.p(table(
        ["year", "headlines", "Bloomberg share", "Bloomberg mean", "Bloomberg video clips, share of all headlines",
         "video clips, share of Bloomberg", "index (headline-weighted)", "index without Bloomberg", "index without Bloomberg video", "equal-weight by outlet"],
        yrows,
    ))
    a26 = agg_days(between(complete, "2026-01-01", last_complete))
    bl26 = a26.by_source().get("Bloomberg", (0.0, 0))
    hs26 = between(on_topic, "2026-01-01", last_complete)
    vid26 = sum(1 for h in hs26 if h["source"] == "Bloomberg" and "/news/videos/" in h["url"])
    share26 = bl26[1] / a26.count
    rep.claim(
        "Bloomberg is 37% of 2026 headlines; 11% of 2026 headlines are Bloomberg video clips", "growth-plan §3",
        "CONFIRMED" if r2(100 * share26, 0) == 37 and r2(100 * vid26 / len(hs26), 0) == 11 else "CHANGED",
        f"Bloomberg {pct(bl26[1], a26.count)} of 2026 on-topic headlines; video clips (`/news/videos/` URLs) "
        f"{pct(vid26, len(hs26))} of all 2026 headlines ({pct(vid26, bl26[1])} of Bloomberg's).",
    )
    y25nb = agg_rows(h for h in between(on_topic, "2025-01-01", "2025-12-31") if h["source"] != "Bloomberg")
    y26nb = agg_rows(h for h in hs26 if h["source"] != "Bloomberg")
    rep.claim(
        "Bloomberg scores positive, so it does not explain the decline", "growth-plan §3",
        "CONFIRMED" if bl26[0] > a26.mean and (y26nb.mean - y25nb.mean) < 0 else "CHANGED",
        f"Bloomberg 2026 mean {fs(bl26[0])} vs index {fs(a26.mean)}. Without Bloomberg, 2025 → 2026 is "
        f"{fs(y25nb.mean, 3)} → {fs(y26nb.mean, 3)} ({fd(y26nb.mean - y25nb.mean, 3)}); "
        f"equal-weight by outlet {fs(y25.equal_weight(), 3)} → {fs(y26.equal_weight(), 3)}.",
    )

    # ── 8. Leaderboard windows ──
    rep.h("8. Leaderboard windows (vs /api/v1/outlets)")
    last_api = api_days[-1]["date"]
    rep.p(
        f"The API's windows run from its last date ({last_api}, which can be the in-progress day) back 30 / 365 days "
        "(dates ≥ last − N, as lib/leaderboard.ts does); recomputed here from /api/v1/daily."
    )
    worst = 0.0
    lrows = []
    for key, n in [("last_30_days", 30), ("last_365_days", 365), ("all_time", 0)]:
        win = api_days if n == 0 else [d for d in api_days if d["date"] >= add_days(last_api, -n)]
        mine = agg_days(win).by_source()
        for row in outlets_doc["windows"][key]:
            m = mine.get(row["source"])
            if m is None:
                worst = float("inf")
                continue
            worst = max(worst, abs(m[0] - row["mean"]))
            if m[1] != row["count"]:
                worst = float("inf")
        if key == "last_365_days":
            lo = add_days(last_api, -365)
            nb = len(between(bf, lo, last_api))
            nr = len(between(rss, lo, last_api))
            for row in outlets_doc["windows"][key]:
                lrows.append((row["rank"], row["source"], fs(row["mean"]), f"{row['count']:,}", fs(mine[row["source"]][0])))
    rep.p(
        f"Max abs difference between recomputed and published outlet means across all three windows: "
        f"{r2(worst, 4) if worst != float('inf') else 'MISMATCH'} (counts {'all equal' if worst != float('inf') else 'differ'}). "
        f"The 365-day window ({add_days(last_api, -365)} → {last_api}) is {pct(nb, nb + nr, 0)} backfill by headline count."
    )
    rep.p(table(["rank", "outlet", "API mean (365d)", "API count", "recomputed"], lrows))
    l365 = {r["source"]: r for r in outlets_doc["windows"]["last_365_days"]}
    tc, gu = l365.get("TechCrunch"), l365.get("The Guardian")
    rep.claim(
        "Over the last 365 days TechCrunch averages +0.19 and The Guardian −0.34",
        "docs/distribution-kit.md, docs/show-hn-draft.md (2026-11-25)",
        "CONFIRMED" if tc and gu and r2(tc["mean"]) == r2(0.19) and r2(gu["mean"]) == r2(-0.34) else "CHANGED",
        f"Live: TechCrunch {fs(tc['mean'])} (rank {tc['rank']}, {tc['count']:,} headlines), "
        f"The Guardian {fs(gu['mean'])} (rank {gu['rank']}, {gu['count']:,}). "
        "Those were checked on 2026-11-25, before the 2026-12 Opus rescore; the rescore and the moving window both shift them.",
    )

    # ── 9. Misc. claims in the drafts ──
    rep.h("9. Other numbers in the drafts")
    rep.claim(
        "~30k on-topic headlines since Jan 2025, plus ~3k set aside as not about AI", "docs/show-hn-draft.md",
        "CONFIRMED" if 29500 <= len(on_topic) <= 32500 and 2500 <= len(rows) - len(on_topic) <= 3500 else "CHANGED",
        f"Export: {len(on_topic):,} on-topic, {len(rows) - len(on_topic):,} off-topic. "
        f"Only {len(rss):,} on-topic headlines are from live RSS; \"since Jan 2025\" needs the backfill caveat.",
    )
    by_date = {d["date"]: d for d in api_days}
    for dt, claimed in [("2026-11-06", -0.25), ("2026-11-19", 0.16)]:
        d = by_date.get(dt)
        rep.claim(
            f"{dt} read {fs(claimed)}", "docs/show-hn-draft.md",
            num_verdict(claimed, d["mean"] if d else None),
            f"Live: {fs(d['mean']) if d else 'no row'} ({d['count'] if d else 0} headlines).",
        )
    rep.claim(
        "13 outlets", "site copy", "CONFIRMED" if len(actives) == 13 else "CHANGED",
        f"{len(actives)} outlets appear in the API's by_source.",
    )

    # ── Summary ──
    rep.h("Verdicts")
    rep.p(table(["verdict", "claim", "where"], [(v, c, s) for c, s, v, _ in rep.verdicts]))

    text = rep.render()
    sys.stdout.write(text)
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
