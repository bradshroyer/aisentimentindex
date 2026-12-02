#!/usr/bin/env python3
"""Export Supabase tables to data/export/ — backup and public dataset.

Run weekly by .github/workflows/export.yml, which commits the output. The
headlines table is the irreplaceable asset (RSS feeds keep about a week of
history and the backfill is no longer run), so the committed export
doubles as the only backup. Read-only; safe to run anytime:

    python scripts/export_data.py
"""

import csv
import json
import re
from pathlib import Path
from typing import Optional

from fetch_and_build import RSS_FEEDS, get_supabase

EXPORT_DIR = Path(__file__).resolve().parent.parent / "data" / "export"

# Explicit column orders keep diffs stable and drop internal columns
# (title_normalized, created_at) from the public artifact. companies_other
# stays out too: it is uncanonical free text, kept for spotting names to add
# to data/topics.json.
HEADLINE_COLUMNS = [
    "id", "date", "timestamp", "source", "title", "summary", "url",
    "score", "score_raw", "scored_by", "about_ai", "rationale",
    "collection",  # derived, not stored; see collection_method()
    # Added 2026-12 at the end, so earlier columns keep their positions.
    "topics", "companies", "tagged_by",  # written by scripts/tag_topics.py
]
# Array columns. JSON keeps them as arrays; a CSV cell joins them with ";"
# (no topic slug or company name contains one) and leaves NULL empty.
ARRAY_COLUMNS = ("topics", "companies")
CSV_LIST_SEP = ";"
DAILY_COLUMNS = ["date", "mean", "count", "pos", "neg", "neu", "sources", "by_source"]

_WHOLE_SECOND_UTC = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\+00:00|Z)$")


def collection_method(timestamp: Optional[str]) -> str:
    """How a headline was collected: "backfill" or "rss".

    The database has no column for this; it is read off the timestamp's
    precision. The NewsAPI.ai backfill (headlines dated 2025-01-01 to
    2026-04-22) stored each article's publish time at whole-second precision.
    Live RSS ingest (since 2026-03-25) stores the ingest time from
    datetime.now(), which has microseconds; Postgres drops trailing zeros, so
    any fractional part (3 to 6 digits) means RSS. Only an ingest landing on
    exactly .000000 would be misread, about one row in a million.
    """
    if timestamp and _WHOLE_SECOND_UTC.match(timestamp):
        return "backfill"
    return "rss"


def fetch_all(sb, table: str, order_col: str) -> list[dict]:
    rows = []
    offset = 0
    page_size = 1000
    while True:
        result = (
            sb.table(table)
            .select("*")
            .order(order_col, desc=False)
            .range(offset, offset + page_size - 1)
            .execute()
        )
        data = result.data or []
        rows.extend(data)
        if len(data) < page_size:
            break
        offset += page_size
    return rows


def dump_json(path: Path, rows: list[dict], columns: list[str]) -> None:
    """JSON array, one row per line — valid JSON that still diffs cleanly."""
    with open(path, "w", encoding="utf-8") as f:
        f.write("[\n")
        last = len(rows) - 1
        for i, row in enumerate(rows):
            projected = {c: row.get(c) for c in columns}
            f.write(json.dumps(projected, ensure_ascii=False))
            f.write(",\n" if i < last else "\n")
        f.write("]\n")


def csv_cell(value):
    """A CSV cell for a list column: items joined with CSV_LIST_SEP; NULL and
    [] both come out empty (tagged_by tells them apart)."""
    if value is None:
        return None
    if any(CSV_LIST_SEP in str(v) for v in value):
        raise ValueError(f"list item contains {CSV_LIST_SEP!r}: {value!r}")
    return CSV_LIST_SEP.join(str(v) for v in value)


def dump_csv(path: Path, rows: list[dict], columns: list[str]) -> None:
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            out = dict(row)
            for c in ARRAY_COLUMNS:
                if c in columns:
                    out[c] = csv_cell(row.get(c))
            writer.writerow(out)


def main():
    sb = get_supabase()
    EXPORT_DIR.mkdir(parents=True, exist_ok=True)

    daily = fetch_all(sb, "daily_scores", "date")
    dump_json(EXPORT_DIR / "daily_scores.json", daily, DAILY_COLUMNS)
    print(f"Exported {len(daily)} daily scores")

    # Retired outlets are out of the index and are not rescored when the
    # scorer changes, so their rows would sit in the public file on an older
    # model's scores. They stay in the database; the export leaves them out.
    all_headlines = fetch_all(sb, "headlines", "id")
    headlines = [h for h in all_headlines if h["source"] in RSS_FEEDS]
    skipped = len(all_headlines) - len(headlines)
    if skipped:
        print(f"Left out {skipped} headlines from retired outlets")
    for h in headlines:
        h["collection"] = collection_method(h.get("timestamp"))
    dump_json(EXPORT_DIR / "headlines.json", headlines, HEADLINE_COLUMNS)
    dump_csv(EXPORT_DIR / "headlines.csv", headlines, HEADLINE_COLUMNS)
    print(f"Exported {len(headlines)} headlines")


if __name__ == "__main__":
    main()
