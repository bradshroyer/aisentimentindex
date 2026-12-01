#!/usr/bin/env python3
"""Re-score headlines with the current Claude scorer.

Two jobs:
- VADER cleanup (default): when a Claude call fails mid-ingest that headline
  falls back to VADER (scored_by='vader') and the day mixes scorers. This
  re-runs Claude over those rows.
- Model migration (--all): every row not already scored by the current
  CLAUDE_MODEL, so a scorer change doesn't leave a step in the series.
  Resumable — rerunning skips rows already moved over. The few headlines
  CLAUDE_MODEL declines are labelled with the fallback model and retried on
  every --all run, so a finished migration reports that handful, not zero.
- Prompt change (--force): every row, including those already on CLAUDE_MODEL,
  because --all cannot tell an old-prompt row from a new one. Use it with
  --batch: an interrupted batch run resumes for free, a direct one starts over.

Affected dates are re-aggregated afterwards so daily_scores stays consistent.
Dry run by default (scores a small sample, writes nothing):

    python3 scripts/rescore.py                  # VADER rows, dry run
    python3 scripts/rescore.py --all --apply    # migrate everything
    python3 scripts/rescore.py --all --apply --batch   # same, at half price
    python3 scripts/rescore.py --force --apply --batch # after editing the prompt

--batch sends the work through the Message Batches API: 50% off, results
usually within the hour (24h at most). The script waits for them. If it is
interrupted, run the SAME command again — it picks the submitted batches back
up from .rescore_batches.json rather than paying for new ones, and refuses to
run a different --batch command until those results are used or the file is
deleted.

If an --apply run is interrupted after it started writing, daily_scores can
lag the rewritten headlines: finish the run, then `reaggregate.py --apply`.

--apply first saves the scores it is about to overwrite to
rescore-backup-<timestamp>.csv in the repo root (git-ignored).
"""

import argparse
import csv
import hashlib
import json
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from fetch_and_build import (
    CLAUDE_MODEL,
    RSS_FEEDS,
    _get_claude_client,
    _score_one_claude,
    claude_request,
    get_supabase,
    parse_claude_message,
    reaggregate_dates,
)

PAGE = 1000
DRY_RUN_SAMPLE = 20
BATCH_CHUNK = 10_000  # API limit is 100,000 requests / 256 MB per batch
BATCH_POLL_SECONDS = 60
ROOT = Path(__file__).resolve().parent.parent
BATCH_STATE = ROOT / ".rescore_batches.json"

# $ per million tokens (input, output, cache read), only for the estimate
# printed at the end. Cache writes bill at 125% of input (5-minute, used by
# direct calls) or 200% (1-hour, used by batches). Batches are half price.
PRICES = {"claude-opus-5-5": (4.00, 20.00, 0.20), "claude-haiku-5-5": (0.10, 0.50, 0.01)}


class Usage:
    """Token totals per (model, batch?) so the run can report what it cost."""

    FIELDS = ("input_tokens", "cache_read_input_tokens",
              "cache_creation_input_tokens", "output_tokens")

    def __init__(self):
        self._lock = threading.Lock()
        self._tokens: Counter = Counter()

    def add(self, msg, batch: bool = False):
        with self._lock:
            self._tokens[(msg.model, batch, "calls")] += 1
            for field in self.FIELDS:
                self._tokens[(msg.model, batch, field)] += getattr(msg.usage, field, 0) or 0

    def report(self):
        total = 0.0
        for model, batch in sorted({(m, b) for m, b, _ in self._tokens}):
            t = {f: self._tokens[(model, batch, f)] for f in (*self.FIELDS, "calls")}
            line = (f"  {model}{' (batch)' if batch else ''}: {t['calls']} calls, "
                    f"{t['input_tokens']:,} input + {t['cache_read_input_tokens']:,} cached + "
                    f"{t['cache_creation_input_tokens']:,} cache-write, {t['output_tokens']:,} output tokens")
            price = next((p for name, p in PRICES.items() if model.startswith(name)), None)
            if price:
                cost = (
                    (t["input_tokens"]
                     + (2.0 if batch else 1.25) * t["cache_creation_input_tokens"]) * price[0]
                    + t["cache_read_input_tokens"] * price[2]
                    + t["output_tokens"] * price[1]
                ) / 1e6 * (0.5 if batch else 1.0)
                total += cost
                line += f" ≈ ${cost:.2f}"
            print(line)
        if total:
            print(f"  estimated cost ≈ ${total:.2f}")


def text_for(row: dict) -> str:
    return f"{row['title']}. {row['summary']}" if row.get("summary") else row["title"]


def load_rows(sb, all_rows: bool, since, force: bool = False) -> list[dict]:
    rows: list[dict] = []
    while True:
        q = sb.table("headlines").select("id,title,summary,source,date,score,about_ai,scored_by")
        if force:
            pass  # everything
        elif all_rows:
            # PostgREST's neq drops NULLs, so match them explicitly.
            q = q.or_(f"scored_by.is.null,scored_by.neq.{CLAUDE_MODEL}")
        else:
            q = q.eq("scored_by", "vader")
        if since:
            q = q.gte("date", since)
        page = q.order("id").range(len(rows), len(rows) + PAGE - 1).execute().data or []
        rows.extend(page)
        if len(page) < PAGE:
            break
    # Retired sources are out of the index; don't pay to rescore them.
    return [r for r in rows if r["source"] in RSS_FEEDS]


def write_backup(rows: list[dict]) -> Path:
    path = ROOT / f"rescore-backup-{datetime.now():%Y%m%d-%H%M%S}.csv"
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "date", "source", "score", "about_ai", "scored_by"])
        for r in rows:
            w.writerow([r["id"], r["date"], r["source"], r["score"], r["about_ai"], r["scored_by"]])
    return path


def batch_signature(args) -> dict:
    """What a set of submitted batches was for. Resuming them under a different
    command, model, prompt or effort would misapply (or discard) paid results."""
    template = json.dumps(claude_request("", cache_ttl="1h"), sort_keys=True)
    return {
        "request": hashlib.sha256(template.encode()).hexdigest()[:16],
        "all": args.all, "force": args.force, "since": args.since, "limit": args.limit,
        "apply": args.apply,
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
            f"({', '.join(state.get('batch_ids', []))}) from a different command or scorer "
            f"version (flags then: --batch {flags}). Rerun that command to use their results, "
            "or delete the file to abandon them."
        )


def run_batches(claude, rows: list[dict], usage: Usage, signature: dict) -> dict:
    """Score rows through the Batches API. Returns {row id: result}, where a
    result is what _score_one_claude returns (a dict, or None). Rows whose request errored,
    expired or was canceled are left out, to be resubmitted by the next run."""
    by_id = {r["id"]: r for r in rows}
    if BATCH_STATE.exists():
        batch_ids = json.loads(BATCH_STATE.read_text())["batch_ids"]
        print(f"Resuming {len(batch_ids)} submitted batch(es): {', '.join(batch_ids)}")
    else:
        # Batch requests run concurrently, so cache hits between them are
        # best-effort. Writing the shared prompt to the 1-hour cache first
        # gives them something to hit. If the prompt is too short to cache,
        # every batch request would pay a 2x cache write for nothing — stop.
        warm = claude.messages.create(**claude_request(text_for(rows[0]), cache_ttl="1h"))
        usage.add(warm)
        if not ((warm.usage.cache_creation_input_tokens or 0)
                + (warm.usage.cache_read_input_tokens or 0)):
            raise SystemExit("The scoring prompt did not cache; not submitting batches. "
                             "Check claude_request() before rerunning.")
        batch_ids = []
        for i in range(0, len(rows), BATCH_CHUNK):
            chunk = rows[i : i + BATCH_CHUNK]
            try:
                # No SDK retries: a retried submit whose first attempt actually
                # landed would start a second, unrecorded, billed batch.
                batch = claude.with_options(max_retries=0).messages.batches.create(requests=[
                    {"custom_id": f"h-{r['id']}",
                     "params": claude_request(text_for(r), cache_ttl="1h")}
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
            usage.add(item.result.message, batch=True)
            try:
                parsed = parse_claude_message(item.result.message)
            except Exception as e:
                print(f"  #{row_id}: unreadable batch result ({e})")
                parsed = None
            if parsed is not None:
                results[row_id] = {**parsed, "model": CLAUDE_MODEL}
            else:
                retry.append(row_id)
    if unfinished:
        print("  batch requests that did not run: "
              + ", ".join(f"{n} {kind}" for kind, n in unfinished.items()))
    # The model ran but declined or was cut off: score these directly, which
    # also brings in the fallback model for refusals.
    if retry:
        print(f"  {len(retry)} request(s) declined or cut off in the batch; scoring them directly")
        for row_id in retry:
            results[row_id] = _score_one_claude(claude, text_for(by_id[row_id]), usage.add)
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true",
                        help="write changes (default: dry run on a small sample)")
    parser.add_argument("--all", action="store_true",
                        help=f"rescore every row not scored by {CLAUDE_MODEL}")
    parser.add_argument("--force", action="store_true",
                        help="rescore every row, even those already on the current model "
                             "(after a prompt change); best with --batch")
    parser.add_argument("--batch", action="store_true",
                        help="use the Batches API: half price, results within ~1h")
    parser.add_argument("--since", help="only rows with date >= YYYY-MM-DD")
    parser.add_argument("--limit", type=int, default=None,
                        help=f"max rows to rescore (dry-run default: {DRY_RUN_SAMPLE})")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()

    claude = _get_claude_client()
    if claude is None:
        raise SystemExit("ANTHROPIC_API_KEY (and the anthropic package) are required to rescore.")
    signature = batch_signature(args)
    if args.batch:
        check_batch_state(signature)

    sb = get_supabase()
    if args.apply:
        # Fail before paying for anything if the column the results go in is missing.
        try:
            sb.table("headlines").select("rationale").limit(1).execute()
        except Exception as e:
            raise SystemExit("headlines.rationale is missing — run scripts/migrations/"
                             f"008_headlines_rationale.sql in the Supabase SQL editor first. ({e})")
    rows = load_rows(sb, args.all, args.since, args.force)
    limit = args.limit if args.limit else (None if args.apply else DRY_RUN_SAMPLE)
    if limit:
        rows = rows[:limit]
    if not rows:
        print("Nothing to rescore.")
        if args.batch and BATCH_STATE.exists():
            BATCH_STATE.unlink()  # same command, and every result is written
        return

    mode = "" if args.apply else f" (dry run, first {len(rows)})"
    print(f"Rescoring {len(rows)} row(s) with {CLAUDE_MODEL}{' via batch' if args.batch else ''}{mode}")
    if args.apply:
        print(f"Previous scores saved to {write_backup(rows).name}")

    usage = Usage()
    batch_results = run_batches(claude, rows, usage, signature) if args.batch else None
    if batch_results is not None and len(batch_results) < len(rows):
        print(f"{len(rows) - len(batch_results)} row(s) have no batch result (request errored, "
              "expired or was canceled, or the row was not in the resumed batches); "
              "run again to submit them")
        rows = [r for r in rows if r["id"] in batch_results]

    write_failed: list[int] = []

    def work(row):
        if batch_results is not None:
            result = batch_results.get(row["id"])
        else:
            result = _score_one_claude(claude, text_for(row), usage.add)
        if result is None:
            return None
        if args.apply:
            update = {"score": round(result["sentiment"], 4), "about_ai": result["about_ai"],
                      "rationale": result["rationale"], "scored_by": result["model"]}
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

    dates_touched: set[str] = set()
    failed = done = off_topic = fell_back = now_on = now_off = 0
    old_kept: list[float] = []
    new_kept: list[float] = []
    verbose = not args.apply and len(rows) <= 50
    try:
        with ThreadPoolExecutor(args.workers) as pool:
            for row, result in zip(rows, pool.map(work, rows)):
                if result is None:
                    failed += 1
                    continue
                score, about_ai, model = result["sentiment"], result["about_ai"], result["model"]
                done += 1
                off_topic += not about_ai
                fell_back += model != CLAUDE_MODEL
                dates_touched.add(row["date"])
                # NULL about_ai (VADER, unjudged) counts as on-topic, as in the index.
                was_on = row["about_ai"] is not False
                now_on += about_ai and not was_on
                now_off += was_on and not about_ai
                if was_on and row["score"] is not None:
                    old_kept.append(row["score"])
                if about_ai:
                    new_kept.append(score)
                if verbose:
                    flag = "" if about_ai else "  [not about AI]"
                    old = f"{row['score']:+.3f}" if row["score"] is not None else "  n/a "
                    print(f"  #{row['id']} {row['date']}  {old} -> {score:+.3f}"
                          f"  {row['title'][:70]}{flag}")
                    print(f"      {result['rationale']}")
                elif args.apply and done % 500 == 0:
                    print(f"  {done}/{len(rows)} rescored", flush=True)

        print(f"{done} rescored, {off_topic} judged not about AI, {failed} failed (left as-is)")
        if fell_back:
            print(f"{fell_back} scored by the fallback model after {CLAUDE_MODEL} declined")
        if old_kept and new_kept:
            print(f"Mean on-topic score: {sum(old_kept) / len(old_kept):+.3f} -> "
                  f"{sum(new_kept) / len(new_kept):+.3f}; "
                  f"{now_on} newly on-topic, {now_off} newly off-topic")
        usage.report()

        if args.apply and dates_touched:
            print(f"Re-aggregating {len(dates_touched)} date(s)")
            reaggregate_dates(sb, dates_touched)
        elif not args.apply:
            print("Dry run complete — pass --apply to write.")
    except BaseException:
        if args.apply:
            print("\nStopped after writes may have begun. Run the same command again to finish, "
                  "then `python3 scripts/reaggregate.py --apply` so daily_scores matches.")
        raise

    if args.batch and BATCH_STATE.exists():
        if write_failed:
            print(f"{len(write_failed)} write(s) failed; run the same command again to retry "
                  "them from the saved batch results (no new API cost)")
        else:
            BATCH_STATE.unlink()


if __name__ == "__main__":
    main()
