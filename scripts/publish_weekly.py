#!/usr/bin/env python3
"""Publish weekly notes: set "published" on the records in data/weekly/.

The site shows a weekly note (/weekly/2026-W49) only when its record says
"published": true (lib/weekly.ts). This script is the only thing that sets it,
and it sets it only for a note that passes everything
`weekly_post.py WEEK --check` checks: the frozen facts still match the live
data as of when they were fetched, the status is DRAFT, today's validator
accepts the text, and the review passed this exact text. Dry run by default; --apply writes. Publishing is a
commit: the note goes live with the deploy that carries the changed file.

    python3 scripts/publish_weekly.py 2026-W49            # is it ready?
    python3 scripts/publish_weekly.py 2026-W49 --apply    # publish it
    python3 scripts/publish_weekly.py --all               # which notes are ready?
    python3 scripts/publish_weekly.py --all --apply       # publish every note that is
    python3 scripts/publish_weekly.py                     # audit: do the published notes still pass?
    python3 scripts/publish_weekly.py --apply             # ...and take down those that don't
    python3 scripts/publish_weekly.py 2026-W40 --unpublish --apply

A published note that stops passing (a dedupe, rescore or reaggregate moved
the data under it) is reported, and with --apply it is taken down
("published": false) until it is drafted again. Run the audit after any of
those. A headline that was ingested after the note's facts were fetched is not
a failure: the note says what date its figures are from. Exit 1 when a note
that was named, or one that is published, fails.

Reads Supabase with the public anon key, like weekly_post.py --check. No API
call, no cost. --unpublish needs no network.
"""

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import weekly_post as wp  # noqa: E402


def set_published(record: dict, published: bool, on: dt.date) -> dict:
    """The record with its publication state changed: "published", the date
    beside it, and the "label" line. Text and facts are untouched, so the
    review's text_sha still matches. A note published before keeps its date."""
    out = {}
    for k, v in record.items():
        if k == "published_on":
            continue
        out[k] = v
        if k == "published":
            out[k] = published
            if published:
                out["published_on"] = record.get("published_on") or on.isoformat()
    out["label"] = wp.status_line(out)
    return out


def decide(record: dict, problems: list, publish: bool) -> str:
    """What to do with one checked note: "publish", "take down", "keep" (it is
    published and still passes), "ready" (it passes; this run wasn't asked to
    publish it) or "not ready"."""
    live = bool(record.get("published"))
    if problems:
        return "take down" if live else "not ready"
    if live:
        return "keep"
    return "publish" if publish else "ready"


def saved_weeks(out_dir: Path) -> list:
    return sorted(p.stem for p in out_dir.glob("*-W*.json"))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("weeks", nargs="*", help="ISO weeks, e.g. 2026-W49. None: audit the published notes")
    parser.add_argument("--all", action="store_true", help="every note in the folder")
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    parser.add_argument("--unpublish", action="store_true", help="take the named weeks down, without checking them")
    parser.add_argument("--out", default=str(wp.OUT_DIR), help="notes directory (default data/weekly)")
    args = parser.parse_args()

    out_dir = Path(args.out)
    today = dt.datetime.now(dt.timezone.utc).date()
    audit = not args.weeks and not args.all
    weeks = saved_weeks(out_dir) if (args.all or audit) else args.weeks
    records = {}
    for w in weeks:
        path = out_dir / f"{w}.json"
        if not path.exists():
            print(f"No note on file for {w} ({path})", file=sys.stderr)
            return 2
        records[w] = json.loads(path.read_text())
    if audit:
        records = {w: r for w, r in records.items() if r.get("published")}
        if not records:
            print("No note is published; nothing to audit. Name a week or pass --all.")
            return 0

    if args.unpublish:
        if audit:
            print("--unpublish needs the weeks named.", file=sys.stderr)
            return 2
        for w, r in records.items():
            if not r.get("published"):
                print(f"{w}: not published; nothing to do")
            elif args.apply:
                wp.write_outputs(set_published(r, False, today), out_dir)
                print(f"{w}: taken down")
            else:
                print(f"{w}: would be taken down (dry run; pass --apply)")
        return 0

    from dotenv import load_dotenv
    load_dotenv()
    sources = wp.load_sources()
    annotations = wp.load_annotations()
    sb = wp.supabase_client()
    daily = wp.fetch_daily_scores(sb)

    failed = 0
    counts: dict = {}
    for w, r in records.items():
        late = 0
        try:
            facts, headlines, late = wp.facts_for_check(sb, r, daily, sources, annotations, today)
            problems = wp.check_problems(r, facts, headlines)
        except wp.IncompleteWeek as e:
            problems = [str(e)]
        action = decide(r, problems, publish=not audit)
        counts[action] = counts.get(action, 0) + 1
        if problems:
            failed += 1
        if action == "publish":
            if args.apply:
                wp.write_outputs(set_published(r, True, today), out_dir)
            print(f"{w}: {'published' if args.apply else 'ready; would be published (dry run)'}")
        elif action == "take down":
            if args.apply:
                wp.write_outputs(set_published(r, False, today), out_dir)
            print(f"{w}: PUBLISHED BUT NO LONGER PASSES; {'taken down' if args.apply else 'would be taken down (dry run)'}")
        elif action == "not ready":
            print(f"{w}: NOT READY, left unpublished")
        elif action == "keep":
            print(f"{w}: published, still passes{wp.late_note(late)}")
        else:
            print(f"{w}: ready{wp.late_note(late)}")
        for x in problems:
            print(f"    - {x}")

    print(", ".join(f"{n} {a}" for a, n in sorted(counts.items())) + ("" if args.apply else " (dry run; pass --apply to write)"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
