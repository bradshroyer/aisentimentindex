#!/usr/bin/env python3
"""Delete stored duplicates of the same article (one outlet, one URL).

Two causes, both fixed at ingest now (see URL_DEDUP_DAYS in fetch_and_build.py):
an outlet edits a headline after publishing, so ingest stored each wording as
a new row; and in March–April 2026 the NewsAPI.ai backfill and live RSS both
stored some of the same stories.

A group is every active-source row with the same outlet and normalize_url()
whose dates all lie within URL_DEDUP_DAYS of each other. Groups that span more
days (republished or evergreen pages) are left alone and reported. In each
group the kept row is an RSS row if there is one (RSS rows are the live
collection), then the lowest id (the first wording ingested, which is the row
ingest itself now keeps).

Dry run by default:

    python3 scripts/dedupe_urls.py            # report, write nothing
    python3 scripts/dedupe_urls.py --apply    # back up, then delete

--apply writes every deleted row to a git-ignored dedupe-backup-*.csv first.
Afterwards run scripts/reaggregate.py --apply to rebuild daily_scores.
"""

import argparse
import csv
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone

from fetch_and_build import (
    RSS_FEEDS,
    URL_DEDUP_DAYS,
    _days_apart,
    get_supabase,
    normalize_url,
)

PAGE = 1000
COLUMNS = "id,title,summary,url,source,date,timestamp,score_raw,score,scored_by,about_ai,rationale"
# Backfill rows carry the article's publish time to the second; RSS rows carry
# the ingest time with fractional seconds (same rule as export_data.py).
_BACKFILL_TS = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\+00:00|Z)$")


def is_rss(row: dict) -> bool:
    return not _BACKFILL_TS.match(row["timestamp"] or "")


def fetch_all(sb) -> list[dict]:
    rows: list[dict] = []
    while True:
        page = (
            sb.table("headlines").select(COLUMNS).order("id")
            .range(len(rows), len(rows) + PAGE - 1).execute().data or []
        )
        rows.extend(page)
        if len(page) < PAGE:
            return rows


def plan(rows: list[dict]) -> tuple[list[dict], list[list[dict]]]:
    """Returns (rows_to_delete, groups_left_alone)."""
    groups: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in rows:
        key = normalize_url(r["url"])
        if r["source"] in RSS_FEEDS and key:
            groups[(r["source"], key)].append(r)
    drop, wide = [], []
    for g in groups.values():
        if len(g) < 2:
            continue
        dates = sorted(r["date"] for r in g)
        if _days_apart(dates[0], dates[-1]) > URL_DEDUP_DAYS:
            wide.append(g)
            continue
        g.sort(key=lambda r: (not is_rss(r), r["id"]))
        drop.extend(g[1:])
    return drop, wide


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="back up and delete (default: dry run)")
    args = parser.parse_args()

    sb = get_supabase()
    rows = fetch_all(sb)
    drop, wide = plan(rows)
    on_topic = sum(1 for r in drop if r["about_ai"] is not False)
    print(f"{len(rows)} headlines; {len(drop)} duplicate row(s) to delete ({on_topic} count toward the index)")
    by_month = Counter((r["date"][:7], "rss" if is_rss(r) else "backfill") for r in drop)
    for (month, kind), n in sorted(by_month.items()):
        print(f"  {month} {kind:8} {n}")
    print(f"{len(wide)} same-URL group(s) span more than {URL_DEDUP_DAYS} day(s); left alone")

    if not args.apply:
        print("Dry run complete — pass --apply to write.")
        return
    if not drop:
        return

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    backup = f"dedupe-backup-{stamp}.csv"
    with open(backup, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS.split(","))
        w.writeheader()
        w.writerows(drop)
    print(f"Backed up {len(drop)} row(s) to {backup}")

    ids = [r["id"] for r in drop]
    deleted = 0
    for i in range(0, len(ids), 200):
        res = sb.table("headlines").delete().in_("id", ids[i:i + 200]).execute()
        deleted += len(res.data or [])
    print(f"Deleted {deleted} row(s). Now run: python3 scripts/reaggregate.py --apply")


if __name__ == "__main__":
    main()
