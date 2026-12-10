#!/usr/bin/env python3
"""Offline tests for scripts/neuralese_tracker.py (no network, no API key, no
database), plus validators for the committed files in data/neuralese/:

    python3 -m unittest scripts/test_neuralese_tracker.py      # from the repo root
"""

import contextlib
import copy
import io
import json
import re
import sys
import tempfile
import time
import unittest
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import neuralese_tracker as nt  # noqa: E402

CURATED_PATH = nt.DATA_DIR / "curated.json"
ISO_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def row(id, day, title, summary="", source="TechCrunch", score=0.0, about_ai=True,
        topics=("products",), collection="rss", rationale=None):
    r = {"id": id, "date": day, "source": source, "title": title, "summary": summary or None,
         "url": f"https://example.com/{id}", "score": score, "about_ai": about_ai,
         "rationale": rationale, "collection": collection}
    if topics is not None:
        r["topics"] = list(topics)
    return r


def labels_doc(labels=None, reviewed_through="2026-06-30"):
    return {"definition_version": nt.DEFINITION_VERSION, "reviewed_through": reviewed_through,
            "note": "test", "labels": dict(labels or {})}


def message(payload, stop_reason="end_turn"):
    """A stand-in for an SDK Message carrying one JSON text block."""
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return SimpleNamespace(
        stop_reason=stop_reason,
        content=[SimpleNamespace(type="thinking", thinking=""),
                 SimpleNamespace(type="text", text=text)],
    )


class Terms(unittest.TestCase):
    def hit(self, key, text):
        return bool(nt.TERM_RES[key].search(text))

    def test_neuralese_is_a_whole_word(self):
        for text in ("AI labs debate neuralese", "'Neuralese' explained", "NEURALESE.",
                     "a neuralese-like code"):
            self.assertTrue(self.hit("neuralese", text), text)
        for text in ("neuraleses", "preneuralese", "neuraleseque", "neural ese", "neurales"):
            self.assertFalse(self.hit("neuralese", text), text)

    def test_looped_layers(self):
        for text in ("a loop transformer", "the Looped Transformer", "recurrent depth",
                     "recurrent-depth reasoning", "Opaque recurrence, and other terms",
                     "looped layers", "a looped layer"):
            self.assertTrue(self.hit("looped_layers", text), text)
        for text in ("a loophole transformer", "recurrent revenue", "in the loop"):
            self.assertFalse(self.hit("looped_layers", text), text)

    def test_chain_of_thought_and_latent_reasoning(self):
        for text in ("chain of thought", "Chain-of-Thought monitoring", "chain-of thought"):
            self.assertTrue(self.hit("chain_of_thought", text), text)
        for text in ("a chain of events", "train of thought", "supply chain thoughts"):
            self.assertFalse(self.hit("chain_of_thought", text), text)
        for text in ("latent reasoning", "latent space reasoning", "Continuous Thought machine"):
            self.assertTrue(self.hit("latent_reasoning", text), text)
        for text in ("latent demand", "reasoning in latent space", "continuous integration"):
            self.assertFalse(self.hit("latent_reasoning", text), text)

    def test_every_term_has_a_key_label_and_compiled_pattern(self):
        self.assertEqual([t["key"] for t in nt.TERMS],
                         ["neuralese", "chain_of_thought", "looped_layers", "latent_reasoning"])
        for t in nt.TERMS:
            self.assertEqual(nt.TERM_RES[t["key"]].pattern, t["pattern"])
            self.assertTrue(t["label"])

    def test_count_terms(self):
        rows = [
            row(3, "2026-03-02", "Labs argue over &#8216;neuralese&#8217;"),
            row(1, "2026-01-05", "A model update", "It drops chain-of-thought output."),
            row(2, "2026-03-02", "Chain of thought, explained", "And neuralese too."),
            row(4, "2026-04-01", "Nothing to see"),
        ]
        by_key = {t["key"]: t for t in nt.count_terms(rows)}
        self.assertEqual(by_key["neuralese"]["matches"], 2)
        self.assertEqual(by_key["neuralese"]["in_title"], 1)  # entity-wrapped title counts
        self.assertEqual(by_key["neuralese"]["story_ids"], [2, 3])
        cot = by_key["chain_of_thought"]
        self.assertEqual((cot["matches"], cot["in_title"], cot["first"], cot["latest"]),
                         (2, 1, "2026-01-05", "2026-03-02"))
        self.assertEqual(cot["story_ids"], [1, 2])
        empty = by_key["latent_reasoning"]
        self.assertEqual((empty["matches"], empty["first"], empty["latest"], empty["story_ids"]),
                         (0, None, None, []))
        self.assertEqual(nt.terms_in(rows[2]), ["neuralese", "chain_of_thought"])


class Through(unittest.TestCase):
    ROWS = [row(1, "2026-12-01", "a"), row(2, "2026-12-09", "b"), row(3, "2026-12-10", "c"),
            row(4, "2026-12-05", "off-topic", about_ai=False),
            row(5, "2026-12-06", "unjudged", about_ai=None)]

    def test_never_the_in_progress_day(self):
        self.assertEqual(nt.compute_through(self.ROWS, date(2026, 12, 10)), "2026-12-09")
        self.assertEqual(nt.compute_through(self.ROWS, date(2026, 12, 9)), "2026-12-08")

    def test_without_timestamps_an_older_export_sets_it(self):
        self.assertEqual(nt.compute_through(self.ROWS, date(2027, 1, 15)), "2026-12-10")
        self.assertEqual(nt.compute_through(self.ROWS[:1], date(2026, 12, 10)), "2026-12-01")

    def stamped(self, rows, ingest_day=None):
        """Rows with an ingest timestamp: their own date, or ingest_day."""
        return [dict(r, timestamp=f"{ingest_day or r['date']}T08:51:31.933244+00:00")
                for r in rows]

    def test_the_day_the_export_was_taken_is_never_counted(self):
        # An export taken part-way through 12-10, run that day or weeks later.
        rows = self.stamped(self.ROWS)
        for today in (date(2026, 12, 10), date(2026, 12, 11), date(2026, 12, 14),
                      date(2027, 1, 15)):
            self.assertEqual(nt.compute_through(rows, today), "2026-12-09", today)
        self.assertEqual(nt.compute_through(rows, date(2026, 12, 9)), "2026-12-08")
        self.assertEqual(nt.compute_through(self.stamped(self.ROWS[:1]), date(2026, 12, 10)),
                         "2026-11-30")
        # Backfill-style rows carry a timestamp too; it only ever lowers the cap.
        self.assertEqual(nt.compute_through(rows + [dict(self.ROWS[0], id=9, timestamp=None)],
                                            date(2027, 1, 15)), "2026-12-09")

    def test_the_scheduled_run_and_a_hand_rerun_agree(self):
        # Sunday 03:43 export: no Sunday rows yet, newest ingest late on Saturday
        # (2026-12-12), so Saturday was still in progress: through is Friday.
        rows = self.stamped([row(1, "2026-12-11", "a"), row(2, "2026-12-12", "b")])
        rows[1]["timestamp"] = "2026-12-12T22:01:00.000001+00:00"
        for today in (date(2026, 12, 13), date(2026, 12, 14), date(2027, 1, 15)):
            self.assertEqual(nt.compute_through(rows, today), "2026-12-11", today)
        # An ingest after midnight, before the export, makes Saturday whole.
        late = dict(rows[1], id=3, timestamp="2026-12-13T02:20:00.123456+00:00")
        for today in (date(2026, 12, 13), date(2026, 12, 14), date(2027, 1, 15)):
            self.assertEqual(nt.compute_through(rows + [late], today), "2026-12-12", today)

    def test_rows_after_through_and_off_topic_rows_are_ignored(self):
        kept = nt.on_topic_rows(self.ROWS, "2026-12-09")
        self.assertEqual([r["id"] for r in kept], [1, 2, 5])  # NULL about_ai counts as on-topic


class Candidates(unittest.TestCase):
    def test_topic_overlap(self):
        r = row(1, "2026-07-01", "A plain headline", topics=("policy", "safety"))
        self.assertTrue(nt.is_candidate(r))
        self.assertTrue(nt.is_candidate(row(2, "2026-07-01", "Plain", topics=("science",))))
        self.assertFalse(nt.is_candidate(row(3, "2026-07-01", "Plain", topics=("products",))))
        self.assertFalse(nt.is_candidate(r, use_topics=False))

    def test_keyword_rules_work_without_topics(self):
        for text in ("New interpretability tool ships", "Opening the black box",
                     "Agents invent their own language", "What a reasoning model costs",
                     "Looped layers arrive", "A study of latent reasoning"):
            r = row(1, "2026-07-01", text, topics=None)
            self.assertTrue(nt.is_candidate(r, use_topics=False), text)
        self.assertFalse(nt.is_candidate(row(1, "2026-07-01", "Nvidia earnings beat", topics=None),
                                         use_topics=False))

    def test_the_rationale_counts_for_candidacy_but_not_for_terms(self):
        r = row(1, "2026-07-01", "A lab result", rationale="The paper is about chain-of-thought.")
        self.assertTrue(nt.is_candidate(r, use_topics=False))
        self.assertEqual(nt.terms_in(r), [])

    def test_export_without_topics_is_detected(self):
        self.assertTrue(nt.export_has_topics([row(1, "2026-07-01", "x")]))
        self.assertFalse(nt.export_has_topics([row(1, "2026-07-01", "x", topics=None)]))
        untagged = row(1, "2026-07-01", "x")
        untagged["topics"] = None
        self.assertFalse(nt.export_has_topics([untagged]))

    def test_pending_is_unlabelled_candidates_of_any_date(self):
        rows = [
            row(1, "2026-06-30", "Old safety story", topics=("safety",)),  # late to the pool
            row(4, "2026-07-03", "Later safety story", topics=("safety",)),
            row(2, "2026-07-01", "Labelled safety story", topics=("safety",)),
            row(3, "2026-07-01", "New safety story", topics=("safety",)),
            row(5, "2026-07-02", "Not a candidate"),
        ]
        labels = {"2": nt.make_label(False, "claude-opus-5-5", "2026-07-05")}
        pending = nt.pending_rows(rows, labels)
        self.assertEqual([r["id"] for r in pending], [1, 3, 4])  # oldest first
        self.assertEqual(nt.pending_rows(rows, labels, use_topics=False), [])
        labels["1"] = nt.make_label(False, "first-pass", "2026-12-10")
        self.assertEqual([r["id"] for r in nt.pending_rows(rows, labels)], [3, 4])


class Labels(unittest.TestCase):
    def test_label_shape(self):
        self.assertEqual(nt.make_label(False, "review", "2026-12-10"),
                         {"match": False, "by": "review", "on": "2026-12-10"})
        self.assertEqual(nt.make_label(True, "hand", "2026-12-10", "c"),
                         {"match": True, "by": "hand", "on": "2026-12-10", "branch": "c"})
        self.assertEqual(nt.make_label(True, "review", "2026-12-10", "b", roundup=True)["roundup"],
                         True)
        # A rejection never carries a branch or a round-up flag.
        self.assertEqual(set(nt.make_label(False, "review", "2026-12-10", "b", roundup=True)),
                         {"match", "by", "on"})
        with self.assertRaises(ValueError):
            nt.make_label(True, "hand", "2026-12-10")
        with self.assertRaises(ValueError):
            nt.make_label(True, "hand", "2026-12-10", "none")

    def test_dump_round_trips_one_entry_per_line_in_id_order(self):
        doc = labels_doc({"900": nt.make_label(False, "review", "2026-12-10"),
                          "12": nt.make_label(True, "hand", "2026-12-10", "a"),
                          "101": nt.make_label(True, "review", "2026-12-10", "b", roundup=True)})
        text = nt.dump_labels(doc)
        self.assertEqual(json.loads(text), doc)
        entry_lines = [ln for ln in text.splitlines() if ln.startswith("    \"")]
        self.assertEqual([ln.split('"')[1] for ln in entry_lines], ["12", "101", "900"])

    def test_labelled_rows_are_never_rejudged(self):
        rows = [row(1, "2026-07-01", "Hand kept out", topics=("safety",)),
                row(2, "2026-07-01", "Model said no", topics=("safety",)),
                row(3, "2026-07-01", "Reviewed", topics=("safety",)),
                row(4, "2026-07-02", "Fresh", topics=("safety",))]
        doc = labels_doc({"1": nt.make_label(False, "hand", "2026-07-03"),
                          "2": nt.make_label(False, "claude-opus-5-5", "2026-07-03"),
                          "3": nt.make_label(True, "review", "2026-07-03", "b")})
        before = copy.deepcopy(doc["labels"])
        seen = []

        def judge(batch):
            seen.extend(r["id"] for r in batch)
            return [{"match": True, "branch": "a", "roundup": False, "reason": "why",
                     "model": "claude-opus-5-5"} for _ in batch]

        out = nt.label_new_rows(rows, doc, "2026-07-10", judge=judge)
        self.assertEqual(seen, [4])
        self.assertEqual({k: doc["labels"][k] for k in before}, before)
        self.assertEqual(out["added"], {"4": {"match": True, "by": "claude-opus-5-5",
                                              "on": "2026-07-10", "branch": "a", "reason": "why"}})
        self.assertEqual((out["judged"], out["failed"], out["skipped"]), (1, 0, 0))

    def test_first_pass_rejections_are_not_rejudged(self):
        rows = [row(1, "2026-06-30", "Rejected at the first pass", topics=("safety",))]
        doc = labels_doc({"1": nt.make_label(False, "first-pass", "2026-12-10")})
        out = nt.label_new_rows(rows, doc, "2026-07-10",
                                judge=lambda batch: self.fail("judge was called"))
        self.assertEqual(out["added"], {})

    def test_an_unlabelled_row_from_the_reviewed_period_is_judged(self):
        # A late ingest, a rescore or a retag can add a candidate there.
        rows = [row(1, "2026-06-30", "Rejected at the first pass", topics=("safety",)),
                row(2, "2026-06-15", "Joined the pool later", topics=("safety",))]
        doc = labels_doc({"1": nt.make_label(False, "first-pass", "2026-12-10")})
        seen = []

        def judge(batch):
            seen.extend(r["id"] for r in batch)
            return [{"match": False, "branch": None, "roundup": False, "reason": "why",
                     "model": "claude-opus-5-5"} for _ in batch]

        out = nt.label_new_rows(rows, doc, "2026-07-10", judge=judge)
        self.assertEqual(seen, [2])
        self.assertEqual(sorted(out["added"]), ["2"])

    def test_the_word_itself_forces_a_row_in_without_a_call(self):
        rows = [row(1, "2026-07-02", "Senators ask labs about neuralese"),
                row(2, "2026-05-01", "Older piece", "Neuralese, in the summary."),  # any date
                row(3, "2026-07-02", "The Download: neuralese, and fusion"),
                row(4, "2026-07-02", "Owner said no to this neuralese item"),
                row(5, "2026-07-02", "neuraleses is not the word")]
        doc = labels_doc({"4": nt.make_label(False, "hand", "2026-07-03")})
        out = nt.label_new_rows(rows, doc, "2026-07-10", judge=None)  # as with --no-model
        self.assertEqual(sorted(out["added"]), ["1", "2", "3"])
        for key in ("1", "2"):
            self.assertEqual(out["added"][key], {"match": True, "by": "term", "on": "2026-07-10",
                                                 "branch": nt.FORCED_BRANCH})
        self.assertTrue(out["added"]["3"]["roundup"])
        self.assertEqual(doc["labels"]["4"]["by"], "hand")
        self.assertFalse(doc["labels"]["4"]["match"])
        self.assertNotIn("5", doc["labels"])
        # With a judge, the forced rows still never reach it.
        doc2 = labels_doc()
        seen = []
        nt.label_new_rows(rows[:1], doc2, "2026-07-10",
                          judge=lambda batch: seen.extend(batch) or [None] * len(batch))
        self.assertEqual(seen, [])
        self.assertEqual(doc2["labels"]["1"]["by"], "term")

    def test_failed_and_skipped_calls_leave_rows_pending(self):
        rows = [row(i, f"2026-07-0{i}", f"Story {i}", topics=("safety",)) for i in (1, 2, 3)]
        doc = labels_doc()
        results = [None, "skipped", {"match": False, "branch": None, "roundup": False,
                                     "reason": None, "model": "claude-haiku-5-5"}]
        out = nt.label_new_rows(rows, doc, "2026-07-10", judge=lambda batch: results)
        self.assertEqual((out["judged"], out["failed"], out["skipped"]), (1, 1, 1))
        self.assertEqual(doc["labels"], {"3": {"match": False, "by": "claude-haiku-5-5",
                                               "on": "2026-07-10"}})
        self.assertEqual([r["id"] for r in nt.pending_rows(rows, doc["labels"])], [1, 2])

    def test_limit_takes_the_oldest_rows(self):
        rows = [row(i, f"2026-07-0{i}", f"Story {i}", topics=("safety",)) for i in (3, 1, 2)]
        seen = []

        def judge(batch):
            seen.extend(r["id"] for r in batch)
            return [None] * len(batch)

        nt.label_new_rows(rows, labels_doc(), "2026-07-10", judge=judge, limit=2)
        self.assertEqual(seen, [1, 2])

    def test_mostly_failed(self):
        self.assertFalse(nt.mostly_failed(0, 0))     # nothing to judge
        self.assertFalse(nt.mostly_failed(15, 0))
        self.assertFalse(nt.mostly_failed(14, 1))    # one odd headline
        self.assertTrue(nt.mostly_failed(7, 7))
        self.assertTrue(nt.mostly_failed(0, 15))     # revoked key, spent credit


class LabelFile(unittest.TestCase):
    """load_labels() refuses a file a run cannot use, before any model call."""

    GOOD = {"1": nt.make_label(True, "review", "2026-12-10", "b"),
            "2": nt.make_label(False, "first-pass", "2026-12-10"),
            "3": nt.make_label(True, "hand", "2026-12-11", "a", reason="Owner's call."),
            "4": nt.make_label(True, "term", "2026-12-11", "c", roundup=True),
            "5": nt.make_label(False, "claude-opus-5-5", "2026-12-12", reason="Launch.")}

    def load(self, labels, **head):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "labels.json"
            doc = {**labels_doc(labels), **head}
            path.write_text(json.dumps(doc))
            return nt.load_labels(path)

    def test_every_kind_of_entry_is_accepted(self):
        for key, label in self.GOOD.items():
            self.assertIsNone(nt.label_problem(key, label), key)
        self.assertEqual(self.load(self.GOOD)["labels"], self.GOOD)
        self.assertEqual(nt.load_labels(Path("/nonexistent/labels.json"))["labels"], {})

    def test_unusable_entries_are_refused(self):
        bad = {
            "x1": nt.make_label(False, "review", "2026-12-10"),
            "6": {"match": True, "by": "hand", "on": "2026-12-11", "reason": "r"},  # no branch
            "7": {"match": True, "by": "hand", "on": "2026-12-11", "branch": "z", "reason": "r"},
            "8": {"match": "yes", "by": "review", "on": "2026-12-10"},
            "9": {"match": False, "on": "2026-12-10"},
            "10": {"match": False, "by": "owner", "on": "2026-12-10"},
            "11": {"match": False, "by": "review", "on": "12/10/2026"},
            "12": {"match": True, "by": "review", "on": "2026-12-10", "branch": "a",
                   "roundup": "yes"},
            "13": {"match": False, "by": "hand", "on": "2026-12-10"},  # no reason
            "14": "out",
        }
        for key, label in bad.items():
            self.assertIsNotNone(nt.label_problem(key, label), key)
        with self.assertRaises(SystemExit) as cm:
            self.load({**self.GOOD, "6": bad["6"]})
        self.assertIn("#6", str(cm.exception.code))
        self.assertIn("branch", str(cm.exception.code))
        with self.assertRaises(SystemExit):
            self.load(self.GOOD, definition_version=nt.DEFINITION_VERSION + 1)
        with self.assertRaises(SystemExit):
            self.load(self.GOOD, reviewed_through=None)


class Request(unittest.TestCase):
    def test_request_shape(self):
        req = nt.judge_request("Title: Anthropic&#8217;s new tool", "claude-haiku-5-5")
        self.assertEqual(req["model"], "claude-haiku-5-5")
        self.assertEqual(req["messages"],
                         [{"role": "user", "content": "Title: Anthropic’s new tool"}])
        self.assertEqual(req["output_config"]["format"],
                         {"type": "json_schema", "schema": nt.JUDGE_OUTPUT_SCHEMA})
        self.assertEqual(req["output_config"]["effort"], "low")
        self.assertEqual(nt.judge_request("x")["model"], "claude-opus-5-5")
        # Only the parameters the repo's other calls use: current models reject
        # sampling parameters, thinking budgets and assistant prefill.
        self.assertEqual(set(req), {"model", "max_tokens", "system", "messages", "output_config"})
        self.assertEqual([m["role"] for m in req["messages"]], ["user"])

    def test_prompt_is_the_cached_prefix_and_headline_is_not_in_it(self):
        req = nt.judge_request("UNIQUE-HEADLINE-TEXT", cache_ttl="1h")
        (system,) = req["system"]
        self.assertEqual(system["cache_control"], {"type": "ephemeral", "ttl": "1h"})
        self.assertEqual(nt.judge_request("x")["system"][0]["cache_control"], {"type": "ephemeral"})
        self.assertNotIn("UNIQUE-HEADLINE-TEXT", system["text"])

    def test_prompt_carries_the_whole_definition(self):
        prompt = nt.JUDGE_PROMPT
        self.assertIn(nt.DEFINITION["subject"], prompt)
        for b in nt.DEFINITION["branches"]:
            self.assertIn(f"({b['branch']}) ", prompt)
            self.assertIn(b["text"], prompt)
        for clause in nt.DEFINITION["out"]:
            self.assertIn(clause, prompt)
        self.assertIn(nt.DEFINITION["roundups"], prompt)
        self.assertEqual(nt.JUDGE_OUTPUT_SCHEMA["properties"]["branch"]["enum"],
                         ["a", "b", "c", "none"])

    def test_the_model_reads_title_summary_and_rationale(self):
        r = row(1, "2026-07-01", "T", "S", rationale="R")
        self.assertEqual(nt.text_for(r), "Title: T\nSummary: S\nRationale: R")
        self.assertEqual(nt.text_for(row(1, "2026-07-01", "T")), "Title: T")

    def test_parse_message(self):
        ok = message({"match": True, "branch": "B", "roundup": True, "reason": " Reads  internals. "})
        self.assertEqual(nt.parse_judge_message(ok),
                         {"match": True, "branch": "b", "roundup": True,
                          "reason": "Reads internals."})
        no = message({"match": False, "branch": "a", "roundup": True, "reason": "Launch story."})
        self.assertEqual(nt.parse_judge_message(no),
                         {"match": False, "branch": None, "roundup": False,
                          "reason": "Launch story."})
        # Unusable answers are None (retried next run), never a silent rejection.
        self.assertIsNone(nt.parse_judge_message(
            message({"match": True, "branch": "none", "roundup": False, "reason": "x"})))
        self.assertIsNone(nt.parse_judge_message(message({"match": "yes", "branch": "a"})))
        self.assertIsNone(nt.parse_judge_message(message({"branch": "a"})))
        self.assertIsNone(nt.parse_judge_message(message({"match": True, "branch": "a"}, "refusal")))
        self.assertIsNone(nt.parse_judge_message(message({"match": True, "branch": "a"},
                                                         "max_tokens")))
        self.assertIsNone(nt.parse_judge_message(message("{not json")))
        self.assertIsNone(nt.parse_judge_message(
            SimpleNamespace(stop_reason="end_turn", content=[])))


class Eval(unittest.TestCase):
    def doc(self):
        labels = {}
        for i in range(1, 6):
            labels[str(i)] = nt.make_label(True, "review", "2026-12-10", "b")
        for i in range(6, 30):
            labels[str(i)] = nt.make_label(False, "review", "2026-12-10")
        labels["40"] = nt.make_label(True, "hand", "2026-12-11", "a")
        labels["41"] = nt.make_label(True, "claude-opus-5-5", "2026-12-12", "a")
        return labels_doc(labels)

    def test_selection_is_review_labels_only_balanced_and_repeatable(self):
        picked = nt.eval_selection(self.doc())
        ids = [i for i, _ in picked]
        self.assertEqual(ids[:5], [1, 2, 3, 4, 5])
        self.assertEqual(len(ids), 10)
        self.assertTrue(all(6 <= i < 30 for i in ids[5:]))
        self.assertEqual(len(set(ids)), 10)
        self.assertEqual(ids, [i for i, _ in nt.eval_selection(self.doc())])
        self.assertNotIn(40, ids)
        self.assertNotIn(41, ids)

    def test_report(self):
        yes = {"match": True, "branch": "b", "roundup": False, "reason": "r"}
        no = {"match": False, "branch": None, "roundup": False, "reason": "r"}
        in_label = nt.make_label(True, "review", "2026-12-10", "b")
        out_label = nt.make_label(False, "review", "2026-12-10")
        pairs = [(row(1, "2026-01-01", "a"), in_label, yes),
                 (row(2, "2026-01-01", "b"), in_label, {**yes, "branch": "a"}),
                 (row(3, "2026-01-01", "c"), in_label, no),
                 (row(4, "2026-01-01", "d"), in_label, yes),
                 (row(5, "2026-01-01", "e"), out_label, no),
                 (row(6, "2026-01-01", "f"), out_label, yes)]
        rep = nt.eval_report(pairs)
        self.assertEqual((rep["n"], rep["agree"], rep["found"], rep["kept_out"]), (6, 4, 3, 1))
        self.assertAlmostEqual(rep["recall"], 0.75)
        self.assertAlmostEqual(rep["precision"], 0.75)
        self.assertEqual(rep["same_branch"], 2)
        self.assertEqual([r["id"] for r, _, _ in rep["disagreements"]], [3, 6])


class Tracker(unittest.TestCase):
    SOURCES = ["Ars Technica", "MIT Tech Review", "TechCrunch", "Wired"]
    ROWS = [
        row(1, "2025-01-10", "Lab shows its model's chain of thought", source="TechCrunch",
            score=0.5, collection="backfill", topics=("products",)),
        row(2, "2025-01-11", "The Download: chain of thought, and more", source="MIT Tech Review",
            score=0.9, collection="backfill"),
        row(3, "2025-02-01", "Chip earnings", source="Wired", score=0.2, collection="backfill"),
        row(4, "2025-08-20", "Researchers read a model's internals", source="Ars Technica",
            score=-0.2, collection="backfill", topics=("science",)),
        row(5, "2025-11-30", "Agents talk in an unreadable code", source="Wired", score=-0.06,
            topics=("safety",)),
        row(6, "2025-11-30", "Judged out", source="Wired", score=-0.9, topics=("safety",)),
        row(7, "2025-11-30", "A looped transformer ships", source="TechCrunch", score=0.05),
        row(8, "2025-11-30", "Off-topic row", source="Wired", score=1.0, about_ai=False),
        row(9, "2025-12-02", "After through", source="Wired", score=1.0, topics=("safety",)),
    ]

    def doc(self):
        return labels_doc({
            "1": nt.make_label(True, "review", "2026-12-10", "a"),
            "2": nt.make_label(True, "review", "2026-12-10", "a", roundup=True),
            "4": nt.make_label(True, "hand", "2026-12-10", "b"),
            "5": nt.make_label(True, "claude-opus-5-5", "2026-12-10", "c"),
            "6": nt.make_label(False, "claude-opus-5-5", "2026-12-10"),
            "7": nt.make_label(True, "review", "2026-12-10", "c"),
            "9": nt.make_label(True, "review", "2026-12-10", "c"),
        }, reviewed_through="2025-11-29")

    def build(self, through="2025-11-30", doc=None, generated_at="2026-01-01T00:00:00Z"):
        rows = nt.on_topic_rows(self.ROWS, through)
        return nt.build_tracker(rows, doc or self.doc(), self.SOURCES, through, generated_at)

    def test_end_to_end(self):
        t = self.build()
        self.assertEqual({k: t[k] for k in ("version", "generated_at", "definition_version",
                                            "first_date", "through", "universe")},
                         {"version": 1, "generated_at": "2026-01-01T00:00:00Z",
                          "definition_version": nt.DEFINITION_VERSION,
                          "first_date": "2025-01-10", "through": "2025-11-30",
                          "universe": {"headlines": 7, "mean": 0.07}})
        self.assertIs(t["definition"], nt.DEFINITION)
        cov = t["coverage"]
        self.assertEqual({k: cov[k] for k in ("count", "roundups", "pending", "mean",
                                              "pos", "neu", "neg")},
                         {"count": 4, "roundups": 1, "pending": 0, "mean": 0.07,
                          "pos": 1, "neu": 1, "neg": 2})
        self.assertEqual(cov["by_branch"], [
            {"branch": "a", "label": "Reasoning visibility", "count": 1},
            {"branch": "b", "label": "Reading the internals", "count": 1},
            {"branch": "c", "label": "Unreadable reasoning or communication", "count": 2}])
        self.assertEqual(cov["by_source"], [
            {"source": "TechCrunch", "count": 2}, {"source": "Ars Technica", "count": 1},
            {"source": "Wired", "count": 1}, {"source": "MIT Tech Review", "count": 0}])
        self.assertEqual([s["id"] for s in cov["stories"]], [7, 5, 4, 2, 1])  # newest first
        first = cov["stories"][0]
        self.assertEqual(first, {
            "id": 7, "date": "2025-11-30", "source": "TechCrunch",
            "title": "A looped transformer ships", "url": "https://example.com/7", "score": 0.05,
            "rationale": None, "collection": "rss", "branch": "c", "roundup": False,
            "uses_term": ["looped_layers"], "labelled_by": "review"})
        self.assertEqual([s["labelled_by"] for s in cov["stories"]],
                         ["review", "claude-opus-5-5", "hand", "review", "review"])
        self.assertEqual({t_["key"]: t_["matches"] for t_ in t["terms"]},
                         {"neuralese": 0, "chain_of_thought": 2, "looped_layers": 1,
                          "latent_reasoning": 0})
        # Deterministic, and JSON-serializable as built.
        self.assertEqual(json.dumps(t, sort_keys=True), json.dumps(self.build(), sort_keys=True))

    def test_roundups_are_listed_but_not_counted(self):
        cov = self.build()["coverage"]
        roundup = next(s for s in cov["stories"] if s["id"] == 2)
        self.assertTrue(roundup["roundup"])
        self.assertEqual(cov["count"] + cov["roundups"], len(cov["stories"]))
        # Its +0.9 would lift the mean from 0.07 to 0.24, and add a positive.
        self.assertEqual(cov["mean"], 0.07)
        self.assertEqual(cov["pos"] + cov["neu"] + cov["neg"], cov["count"])
        self.assertEqual(sum(q["count"] for q in cov["by_quarter"]), cov["count"])
        self.assertEqual(sum(s["count"] for s in cov["by_source"]), cov["count"])
        self.assertEqual(sum(b["count"] for b in cov["by_branch"]), cov["count"])

    def test_quarter_table(self):
        quarters = self.build()["coverage"]["by_quarter"]
        self.assertEqual(quarters, [
            {"quarter": "2025-Q1", "count": 1, "universe": 3, "per_1000": 333.33,
             "backfill": 1, "rss": 0, "partial": False},
            {"quarter": "2025-Q2", "count": 0, "universe": 0, "per_1000": 0.0,
             "backfill": 0, "rss": 0, "partial": False},
            {"quarter": "2025-Q3", "count": 1, "universe": 1, "per_1000": 1000.0,
             "backfill": 1, "rss": 0, "partial": False},
            {"quarter": "2025-Q4", "count": 2, "universe": 3, "per_1000": 666.67,
             "backfill": 0, "rss": 2, "partial": True},
        ])

    def test_partial_flag_is_off_on_a_quarters_last_day(self):
        self.assertFalse(self.build(through="2025-12-31")["coverage"]["by_quarter"][-1]["partial"])
        self.assertTrue(self.build(through="2025-12-30")["coverage"]["by_quarter"][-1]["partial"])
        self.assertEqual([nt.quarter_end(q) for q in ("2025-Q1", "2025-Q2", "2025-Q3", "2025-Q4")],
                         ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"])
        self.assertEqual(nt.quarter_end("2024-Q1"), "2024-03-31")
        self.assertEqual(nt.quarters_between("2025-11-02", "2026-04-01"),
                         ["2025-Q4", "2026-Q1", "2026-Q2"])
        self.assertEqual(nt.quarters_between("2026-05-01", "2026-06-30"), ["2026-Q2"])

    def test_rows_after_through_are_left_out_even_when_labelled(self):
        self.assertNotIn(9, [s["id"] for s in self.build()["coverage"]["stories"]])
        later = self.build(through="2025-12-02")
        self.assertIn(9, [s["id"] for s in later["coverage"]["stories"]])
        self.assertEqual(later["universe"]["headlines"], 8)

    def test_pending_counts_unlabelled_candidates_whatever_reviewed_through_says(self):
        doc = self.doc()
        del doc["labels"]["5"], doc["labels"]["6"]
        self.assertEqual(self.build(doc=doc)["coverage"]["pending"], 2)
        doc["reviewed_through"] = "2025-11-30"
        self.assertEqual(self.build(doc=doc)["coverage"]["pending"], 2)
        self.assertEqual(self.build(doc=doc)["coverage"]["reviewed_through"], "2025-11-30")

    def test_pos_neu_neg_use_the_sites_band(self):
        self.assertEqual(nt.NEUTRAL_BAND, 0.05)
        self.assertEqual(nt.sentiment_counts([0.05, -0.05, 0.0, 0.051, -0.051, 0.9, -1.0]),
                         {"pos": 2, "neu": 3, "neg": 2})
        self.assertEqual(nt.sentiment_counts([]), {"pos": 0, "neu": 0, "neg": 0})

    def test_rounding(self):
        self.assertEqual(nt.mean2([0.1, 0.2, 0.25]), 0.18)
        self.assertIsNone(nt.mean2([]))
        self.assertEqual(str(nt.mean2([-0.004, 0.0])), "0.0")  # never -0.0

    def test_change_report_ignores_generated_at(self):
        old = self.build()
        new = self.build(generated_at="2026-02-02T00:00:00Z")
        self.assertTrue(nt.same_tracker(old, new))
        self.assertEqual(nt.describe_changes(old, new), [])
        self.assertEqual(nt.describe_changes(None, new), ["tracker.json does not exist yet"])
        doc = self.doc()
        doc["labels"]["6"] = nt.make_label(True, "hand", "2026-12-11", "b")
        changed = nt.describe_changes(old, self.build(doc=doc))
        self.assertIn("coverage.count: 4 -> 5", changed)
        self.assertTrue(any(line.startswith("+ story #6 ") for line in changed))

    def test_active_sources_come_from_sources_json(self):
        names = nt.active_sources()
        self.assertEqual(len(names), 13)
        self.assertNotIn("VentureBeat AI", names)


class CommittedFiles(unittest.TestCase):
    """data/neuralese/labels.json and tracker.json, as committed."""

    @classmethod
    def setUpClass(cls):
        if not (nt.LABELS_PATH.exists() and nt.TRACKER_PATH.exists()):
            raise unittest.SkipTest("data/neuralese/labels.json or tracker.json not built yet")
        cls.labels_doc = json.loads(nt.LABELS_PATH.read_text())
        cls.labels = cls.labels_doc["labels"]
        cls.tracker = json.loads(nt.TRACKER_PATH.read_text())
        cls.cov = cls.tracker["coverage"]

    def test_labels_are_well_formed(self):
        self.assertEqual(self.labels_doc["definition_version"], nt.DEFINITION_VERSION)
        self.assertRegex(self.labels_doc["reviewed_through"], ISO_DAY)
        self.assertTrue(self.labels_doc["note"])
        for key, label in self.labels.items():
            self.assertTrue(key.isdigit(), key)
            self.assertIsInstance(label["match"], bool, key)
            self.assertTrue(label["by"] in ("review", "first-pass", "hand", "term")
                            or label["by"].startswith("claude-"), f"#{key} by {label['by']!r}")
            self.assertIsNone(nt.label_problem(key, label), key)
            if label["by"] == "first-pass":
                self.assertEqual(label, {"match": False, "by": "first-pass", "on": "2026-12-10"})
            self.assertRegex(label["on"], ISO_DAY)
            if label["match"]:
                self.assertIn(label.get("branch"), nt.BRANCH_KEYS, key)
            else:
                self.assertNotIn("branch", label, key)
            if "roundup" in label:
                self.assertTrue(label["match"] and label["roundup"] is True, key)
            self.assertLessEqual(set(label), {"match", "by", "on", "branch", "roundup", "reason"})

    def test_the_review_is_recorded(self):
        # Every candidate the 2026-12-10 review read has an entry: 112 voted
        # ("review"), one vote overridden by hand, 2,129 first-pass rejections.
        self.assertIsNotNone(nt.load_labels(nt.LABELS_PATH))
        by = {}
        for label in self.labels.values():
            if label["on"] == "2026-12-10":
                by[label["by"]] = by.get(label["by"], 0) + 1
        self.assertEqual(by.get("first-pass"), 2129)
        self.assertEqual(by.get("review"), 112)
        self.assertEqual(self.labels_doc["reviewed_through"], "2026-12-09")
        self.assertEqual(self.cov["reviewed_through"], self.labels_doc["reviewed_through"])
        self.assertGreaterEqual(self.cov["candidates"], 2242)

    def test_every_story_has_a_match_label(self):
        for s in self.cov["stories"]:
            label = self.labels.get(str(s["id"]))
            self.assertIsNotNone(label, f"story #{s['id']} has no label")
            self.assertTrue(label["match"], f"story #{s['id']} is labelled out")
            self.assertEqual(s["branch"], label["branch"])
            self.assertEqual(s["roundup"], bool(label.get("roundup")))
            self.assertEqual(s["labelled_by"], label["by"])

    def test_counts_add_up(self):
        t, cov = self.tracker, self.cov
        self.assertEqual(t["version"], nt.TRACKER_VERSION)
        self.assertEqual(t["definition_version"], nt.DEFINITION_VERSION)
        self.assertEqual(t["definition"], nt.DEFINITION)
        stories = cov["stories"]
        counted = [s for s in stories if not s["roundup"]]
        self.assertEqual(len({s["id"] for s in stories}), len(stories))
        self.assertEqual(cov["count"], len(counted))
        self.assertEqual(cov["roundups"], len(stories) - len(counted))
        self.assertEqual(cov["pos"] + cov["neu"] + cov["neg"], cov["count"])
        self.assertEqual(nt.sentiment_counts([s["score"] for s in counted]),
                         {k: cov[k] for k in ("pos", "neu", "neg")})
        self.assertEqual(cov["mean"], nt.mean2([s["score"] for s in counted]))
        self.assertEqual(sum(b["count"] for b in cov["by_branch"]), cov["count"])
        self.assertEqual([b["branch"] for b in cov["by_branch"]], nt.BRANCH_KEYS)
        self.assertEqual(sum(s["count"] for s in cov["by_source"]), cov["count"])
        self.assertEqual(sorted(s["source"] for s in cov["by_source"]), sorted(nt.active_sources()))
        self.assertEqual(cov["by_source"],
                         sorted(cov["by_source"], key=lambda x: (-x["count"], x["source"])))
        self.assertIsInstance(cov["pending"], int)
        self.assertGreaterEqual(cov["pending"], 0)

    def test_quarter_table_adds_up(self):
        t, cov = self.tracker, self.cov
        quarters = cov["by_quarter"]
        self.assertEqual([q["quarter"] for q in quarters],
                         nt.quarters_between(t["first_date"], t["through"]))
        self.assertEqual(sum(q["count"] for q in quarters), cov["count"])
        self.assertEqual(sum(q["universe"] for q in quarters), t["universe"]["headlines"])
        counted = [s for s in cov["stories"] if not s["roundup"]]
        for q in quarters:
            self.assertEqual(q["count"],
                             sum(1 for s in counted if nt.quarter_of(s["date"]) == q["quarter"]))
            self.assertEqual(q["backfill"] + q["rss"], q["count"])
            if q["universe"]:
                self.assertEqual(q["per_1000"], nt.round2(q["count"] / q["universe"] * 1000))
        self.assertEqual([q["partial"] for q in quarters[:-1]], [False] * (len(quarters) - 1))
        self.assertEqual(quarters[-1]["partial"],
                         t["through"] != nt.quarter_end(quarters[-1]["quarter"]))

    def test_stories_and_terms(self):
        t, cov = self.tracker, self.cov
        stories = cov["stories"]
        self.assertEqual(stories, sorted(stories, key=lambda s: (s["date"], s["id"]), reverse=True))
        term_keys = [term["key"] for term in nt.TERMS]
        for s in stories:
            self.assertTrue(t["first_date"] <= s["date"] <= t["through"], s["id"])
            self.assertIn(s["source"], nt.active_sources())
            self.assertTrue(s["url"].startswith("https://"), s["id"])
            self.assertIn(s["collection"], ("backfill", "rss"))
            self.assertLessEqual(set(s["uses_term"]), set(term_keys))
        self.assertEqual([term["key"] for term in t["terms"]], term_keys)
        by_id = {s["id"]: s for s in stories}
        for term in t["terms"]:
            self.assertEqual(term["matches"], len(term["story_ids"]))
            self.assertLessEqual(term["in_title"], term["matches"])
            self.assertEqual(term["first"] is None, term["matches"] == 0)
            for sid in term["story_ids"]:
                if sid in by_id:  # a tracked story that uses the term says so
                    self.assertIn(term["key"], by_id[sid]["uses_term"])
        # The word itself forces a headline in, unless the owner took it out by hand.
        word = next(term for term in t["terms"] if term["key"] == nt.FORCED_TERM)
        for sid in word["story_ids"]:
            self.assertTrue(sid in by_id or self.labels.get(str(sid), {}).get("by") == "hand",
                            f"#{sid} uses the word but is not tracked")


class Curated(unittest.TestCase):
    """data/neuralese/curated.json: the hand-edited sources and snapshot."""

    @classmethod
    def setUpClass(cls):
        if not CURATED_PATH.exists():
            raise unittest.SkipTest("data/neuralese/curated.json does not exist yet")
        cls.doc = json.loads(CURATED_PATH.read_text())
        cls.reviewed = cls.doc["reviewed"]
        cls.sources = cls.doc["sources"]

    def walk(self, node, path=""):
        """(path, key, value) for every dict entry outside the sources list."""
        if isinstance(node, dict):
            for k, v in node.items():
                if path == "" and k == "sources":
                    continue
                yield path, k, v
                yield from self.walk(v, f"{path}/{k}")
        elif isinstance(node, list):
            for i, v in enumerate(node):
                yield from self.walk(v, f"{path}[{i}]")

    def cited(self):
        ids = []
        for path, k, v in self.walk(self.doc):
            if k == "source" and isinstance(v, str):
                ids.append((path, v))
            elif k == "sources":
                self.assertIsInstance(v, list, path)
                ids.extend((path, s) for s in v)
        return ids

    def test_reviewed_is_a_date_not_in_the_future(self):
        self.assertRegex(self.reviewed, ISO_DAY)
        date.fromisoformat(self.reviewed)
        self.assertLessEqual(self.reviewed, date.today().isoformat())

    def test_every_source_is_complete(self):
        ids = [s["id"] for s in self.sources]
        self.assertEqual(len(ids), len(set(ids)), "duplicate source id")
        for s in self.sources:
            sid = s["id"]
            self.assertTrue(s.get("label"), sid)
            self.assertTrue(str(s.get("url", "")).startswith("https://"), f"{sid}: needs an https url")
            for field in ("date", "checked"):
                self.assertRegex(str(s.get(field)), ISO_DAY, f"{sid}: {field}")
                date.fromisoformat(s[field])
                self.assertLessEqual(s[field], self.reviewed, f"{sid}: {field} is after reviewed")
            self.assertIn(s.get("verification"), ("primary", "secondary"), sid)
            self.assertEqual(bool(s.get("via")), s["verification"] == "secondary",
                             f"{sid}: \"via\" goes with verification \"secondary\", and only with it")

    def test_every_cited_source_resolves_and_every_source_is_cited(self):
        known = {s["id"] for s in self.sources}
        cited = self.cited()
        for path, sid in cited:
            self.assertIn(sid, known, f"{path} cites unknown source {sid!r}")
        self.assertEqual(known - {sid for _, sid in cited}, set(), "sources nobody cites")

    def test_no_date_is_after_reviewed(self):
        for path, k, v in self.walk(self.doc):
            if k in ("date", "checked", "reviewed"):
                self.assertRegex(str(v), ISO_DAY, f"{path}/{k}")
                date.fromisoformat(v)
                self.assertLessEqual(v, self.reviewed, f"{path}/{k} is after reviewed")

    def test_key_dates(self):
        key_dates = self.doc.get("key_dates", [])
        dates = [k["date"] for k in key_dates]
        self.assertEqual(dates, sorted(dates), "key_dates must be in ascending date order")
        for k in key_dates:
            self.assertTrue(k.get("label"), k["date"])
            self.assertIsInstance(k.get("source"), str, k["date"])
            covered = k.get("covered_by", [])
            self.assertIsInstance(covered, list, k["date"])
            for sid in covered:
                self.assertTrue(isinstance(sid, int) and not isinstance(sid, bool),
                                f"{k['date']}: covered_by {sid!r} is not an integer id")
            self.assertEqual(len(covered), len(set(covered)), k["date"])


# ── The model pass and main(), with a fake client ──

class ApiError(Exception):
    """Stands in for anthropic.APIError, so these tests need no SDK."""


FAKE_SDK = {"anthropic": SimpleNamespace(APIError=ApiError)}


def answer(match=False, stop_reason="end_turn", reason="why"):
    return message({"match": match, "branch": "a" if match else "none", "roundup": False,
                    "reason": reason}, stop_reason)


class FakeClient:
    """client.messages.create(**request) returns reply(model, headline text),
    or raises it when it is an exception."""

    def __init__(self, reply):
        self.reply, self.calls, self.messages = reply, [], self

    def create(self, **request):
        text = request["messages"][0]["content"]
        self.calls.append((request["model"], text))
        out = self.reply(request["model"], text)
        if isinstance(out, Exception):
            raise out
        return out


class FakeSpend:
    """tag_topics.Spend at a flat price per call."""

    def __init__(self, per_call=0.01):
        self.usd, self.per_call = 0.0, per_call

    def add(self, msg):
        self.usd += self.per_call

    def report(self):
        pass


class ModelPass(unittest.TestCase):
    OTHER = nt.JUDGE_FALLBACK[nt.JUDGE_MODEL]

    def setUp(self):
        for cm in (mock.patch.dict(sys.modules, FAKE_SDK), contextlib.redirect_stdout(io.StringIO())):
            cm.__enter__()
            self.addCleanup(cm.__exit__, None, None, None)

    def test_a_refusal_is_retried_once_on_the_other_model(self):
        c = FakeClient(lambda model, text: answer(True, "refusal" if model == nt.JUDGE_MODEL
                                                  else "end_turn"))
        self.assertEqual(nt.judge_one(c, row(1, "2026-07-01", "T"))["model"], self.OTHER)
        self.assertEqual([m for m, _ in c.calls], [nt.JUDGE_MODEL, self.OTHER])
        both = FakeClient(lambda model, text: answer(True, "refusal"))
        self.assertIsNone(nt.judge_one(both, row(1, "2026-07-01", "T")))
        self.assertEqual(len(both.calls), 2)

    def test_other_failures_are_none_without_a_second_call(self):
        cut = FakeClient(lambda model, text: answer(True, "max_tokens"))
        self.assertIsNone(nt.judge_one(cut, row(1, "2026-07-01", "T")))
        self.assertEqual(len(cut.calls), 1)
        down = FakeClient(lambda model, text: ApiError("credit balance is too low"))
        self.assertIsNone(nt.judge_one(down, row(1, "2026-07-01", "T")))
        self.assertEqual(len(down.calls), 1)

    def test_results_come_back_in_row_order(self):
        ids = list(range(1, 13))

        def reply(model, text):
            n = int(text.split()[-1])
            time.sleep(0.002 * (13 - n))  # later rows answer first
            return answer(n % 3 == 0, reason=text)

        judge = nt.make_judge(FakeClient(reply), nt.JUDGE_MODEL, "low", FakeSpend(), None, 4)
        results = judge([row(i, "2026-07-01", f"Story {i}") for i in ids])
        self.assertEqual([r["reason"] for r in results], [f"Title: Story {i}" for i in ids])
        self.assertEqual([r["match"] for r in results], [i % 3 == 0 for i in ids])

    def test_the_budget_stops_the_calls(self):
        c = FakeClient(lambda model, text: answer())
        judge = nt.make_judge(c, nt.JUDGE_MODEL, "low", FakeSpend(0.01), 0.01, 4)
        results = judge([row(i, "2026-07-01", f"Story {i}") for i in range(1, 6)])
        self.assertEqual(results[0]["model"], nt.JUDGE_MODEL)
        self.assertEqual(results[1:], ["skipped"] * 4)
        self.assertEqual(len(c.calls), 1)

    def test_an_unexpected_error_costs_only_its_own_row(self):
        def reply(model, text):
            if "Story 2" in text:
                return RuntimeError("not an API error")
            return answer()

        c = FakeClient(reply)
        results = nt.make_judge(c, nt.JUDGE_MODEL, "low", FakeSpend(), None, 2)(
            [row(i, "2026-07-01", f"Story {i}") for i in (1, 2, 3)])
        self.assertEqual([r if r is None else r["match"] for r in results], [False, None, False])
        self.assertEqual(len(c.calls), 3)

    def test_max_seconds_stops_new_calls(self):
        rows = [row(i, "2026-07-01", f"Story {i}") for i in range(1, 6)]
        c = FakeClient(lambda model, text: answer())
        self.assertEqual(nt.make_judge(c, nt.JUDGE_MODEL, "low", FakeSpend(), None, 2, 0)(rows),
                         ["skipped"] * 5)
        self.assertEqual(c.calls, [])

        def slow(model, text):
            time.sleep(0.2)
            return answer()

        c = FakeClient(slow)
        results = nt.make_judge(c, nt.JUDGE_MODEL, "low", FakeSpend(), None, 1, 0.3)(rows)
        # Calls start at 0s and 0.2s; at 0.4s the time is up.
        self.assertEqual([r if r == "skipped" else "judged" for r in results],
                         ["judged", "judged", "skipped", "skipped", "skipped"])
        self.assertEqual(len(c.calls), 2)

    def test_eval_limit_keeps_the_sample_balanced(self):
        labels = {str(i): nt.make_label(True, "review", "2026-12-10", "b") for i in range(1, 6)}
        labels.update({str(i): nt.make_label(False, "review", "2026-12-10")
                       for i in range(6, 30)})
        labels.update({str(i): nt.make_label(False, "first-pass", "2026-12-10")
                       for i in range(30, 60)})
        doc = labels_doc(labels)
        rows_by_id = {i: row(i, "2026-07-01", f"Story {i}") for i in range(1, 60)}
        for limit, want in ((4, (2, 2)), (5, (3, 2)), (1, (1, 0)), (None, (5, 5))):
            c = FakeClient(lambda model, text: answer())
            args = SimpleNamespace(limit=limit, model=nt.JUDGE_MODEL, effort="low", budget=None,
                                   workers=2, max_seconds=None)
            nt.run_eval(args, rows_by_id, doc, c, FakeSpend())
            judged = [int(text.split()[-1]) for _, text in c.calls]
            self.assertEqual((sum(1 for i in judged if i <= 5),
                              sum(1 for i in judged if i > 5)), want, limit)
            self.assertTrue(all(i < 30 for i in judged))  # never a first-pass entry


class Main(unittest.TestCase):
    """main() against a temp export, labels file and tracker."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        self.export, self.labels, self.tracker = d / "e.json", d / "labels.json", d / "tracker.json"
        self.export.write_text(json.dumps([
            row(1, "2026-06-20", "Reviewed and in", topics=("safety",)),
            row(2, "2026-07-01", "Story 2", topics=("safety",)),
            row(3, "2026-07-02", "Story 3", topics=("science",)),
            row(4, "2026-07-03", "Not a candidate"),
            row(5, "2026-07-03", "Story 5", topics=("safety",))]))
        self.labels.write_text(nt.dump_labels(
            labels_doc({"1": nt.make_label(True, "review", "2026-06-30", "b")})))

    def run_main(self, *flags, client=None, today="2026-07-10"):
        """Exit status of one run: 0, or 1 for any nonzero exit."""
        argv = ["neuralese_tracker.py", "--export", str(self.export), "--labels", str(self.labels),
                "--out", str(self.tracker), "--today", today, *flags]
        fakes = {**FAKE_SDK,
                 "fetch_and_build": SimpleNamespace(_get_claude_client=lambda: client),
                 "tag_topics": SimpleNamespace(Spend=FakeSpend)}
        with mock.patch.dict(sys.modules, fakes), mock.patch.object(sys, "argv", argv), \
                contextlib.redirect_stdout(io.StringIO()):
            try:
                nt.main()
            except SystemExit as e:
                return 0 if e.code in (None, 0) else 1
        return 0

    def files(self):
        return [(p.read_bytes(), p.stat().st_mtime_ns) if p.exists() else None
                for p in (self.labels, self.tracker)]

    def read(self, path):
        return json.loads(path.read_text())

    def test_a_dry_run_calls_the_model_and_writes_nothing(self):
        before = self.files()
        c = FakeClient(lambda model, text: answer(True))
        self.assertEqual(self.run_main(client=c), 0)
        self.assertEqual(len(c.calls), 3)
        self.assertEqual(self.run_main(client=FakeClient(lambda model, text: ApiError("down"))), 0)
        self.assertEqual(self.files(), before)

    def test_apply_labels_the_right_rows_and_a_second_run_writes_nothing(self):
        c = FakeClient(lambda model, text: answer("Story 3" in text))
        self.assertEqual(self.run_main("--apply", client=c), 0)
        self.assertEqual({k: v["match"] for k, v in self.read(self.labels)["labels"].items()},
                         {"1": True, "2": False, "3": True, "5": False})
        self.assertEqual([s["id"] for s in self.read(self.tracker)["coverage"]["stories"]], [3, 1])
        written = self.files()
        self.assertEqual(self.run_main("--apply", client=c), 0)
        self.assertEqual(len(c.calls), 3)  # nothing was left to judge
        self.assertEqual(self.files(), written)

    def test_apply_exits_nonzero_when_it_cannot_judge_but_still_writes(self):
        self.assertEqual(self.run_main("--apply", client=None), 1)  # no API key
        self.assertEqual(self.read(self.tracker)["coverage"]["pending"], 3)
        c = FakeClient(lambda model, text: answer())
        self.assertEqual(self.run_main("--apply", "--budget", "0.001", client=c), 1)
        self.assertEqual(c.calls, [])
        self.assertEqual(self.run_main("--apply", "--no-model"), 0)  # asked not to: not a failure

    def test_apply_exits_nonzero_only_when_most_calls_fail(self):
        one = FakeClient(lambda model, text: ApiError("odd") if "Story 2" in text else answer())
        self.assertEqual(self.run_main("--apply", client=one), 0)
        self.assertEqual(sorted(self.read(self.labels)["labels"]), ["1", "3", "5"])
        down = FakeClient(lambda model, text: ApiError("credit balance is too low"))
        self.assertEqual(self.run_main("--apply", client=down), 1)  # 0 judged, 1 failed
        self.assertEqual(self.read(self.tracker)["coverage"]["pending"], 1)

    def test_an_older_export_is_refused_under_apply(self):
        self.assertEqual(self.run_main("--apply", "--no-model"), 0)  # through 2026-07-03
        before = self.files()
        self.assertEqual(self.run_main("--apply", "--no-model", today="2026-07-02"), 1)
        self.assertEqual(self.run_main("--no-model", today="2026-07-02"), 0)  # dry run: a warning
        self.assertEqual(self.files(), before)

    def test_max_seconds_leaves_rows_pending_and_still_writes(self):
        c = FakeClient(lambda model, text: answer(True))
        self.assertEqual(self.run_main("--apply", "--max-seconds", "0", client=c), 0)
        self.assertEqual(c.calls, [])
        self.assertEqual(sorted(self.read(self.labels)["labels"]), ["1"])
        self.assertEqual(self.read(self.tracker)["coverage"]["pending"], 3)

    def test_an_export_without_topics_is_refused_under_apply(self):
        rows = json.loads(self.export.read_text())
        for r in rows:
            r.pop("topics")
        self.export.write_text(json.dumps(rows))
        before = self.files()
        c = FakeClient(lambda model, text: answer())
        self.assertEqual(self.run_main("--apply", client=c), 1)
        self.assertEqual(c.calls, [])
        self.assertEqual(self.files(), before)
        self.assertEqual(self.run_main("--no-model"), 0)  # a dry run only warns

    def test_an_unusable_label_stops_the_run_before_any_call(self):
        doc = self.read(self.labels)
        doc["labels"]["1"].pop("branch")
        self.labels.write_text(nt.dump_labels(doc))
        before = self.files()
        c = FakeClient(lambda model, text: answer())
        self.assertEqual(self.run_main("--apply", client=c), 1)
        self.assertEqual(c.calls, [])
        self.assertEqual(self.files(), before)

    def test_a_hand_rerun_against_a_mid_day_export_keeps_through(self):
        rows = json.loads(self.export.read_text())
        for r in rows:
            r["timestamp"] = f"{r['date']}T08:51:31.933244+00:00"
        self.export.write_text(json.dumps(rows))
        self.assertEqual(self.run_main("--apply", "--no-model", today="2026-07-03"), 0)
        self.assertEqual(self.read(self.tracker)["through"], "2026-07-02")
        before = self.files()
        self.assertEqual(self.run_main("--apply", "--no-model", today="2026-07-10"), 0)
        self.assertEqual(self.files(), before)


if __name__ == "__main__":
    unittest.main()
