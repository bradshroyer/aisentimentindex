#!/usr/bin/env python3
"""Offline tests for scripts/tag_topics.py (no network, no API key, no database):

    python3 -m unittest scripts/test_tag_topics.py      # from the repo root
"""

import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fetch_and_build as fb  # noqa: E402
import tag_topics as tt  # noqa: E402


def message(payload, stop_reason="end_turn"):
    """A stand-in for an SDK Message carrying one JSON text block."""
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return SimpleNamespace(
        stop_reason=stop_reason,
        content=[SimpleNamespace(type="thinking", thinking=""),
                 SimpleNamespace(type="text", text=text)],
    )


class Taxonomy(unittest.TestCase):
    def test_topic_list_shape(self):
        self.assertEqual(len(tt.TOPIC_SLUGS), len(set(tt.TOPIC_SLUGS)))
        self.assertEqual(tt.TOPIC_SLUGS[-1], "other")
        for t in tt.TOPICS:
            self.assertEqual(t["slug"], tt.slugify(t["slug"]), "slugs must be URL-safe")
            self.assertTrue(t["label"] and t["definition"])

    def test_company_slugs_match_names_and_are_unique(self):
        slugs = [c["slug"] for c in tt.COMPANIES]
        self.assertEqual(len(slugs), len(set(slugs)))
        for c in tt.COMPANIES:
            self.assertEqual(c["slug"], tt.slugify(c["name"]))

    def test_no_alias_points_at_two_companies(self):
        owners = {}
        for c in tt.COMPANIES:
            for name in (c["name"], *c["aliases"]):
                key = tt.alias_key(name)
                self.assertIn(owners.setdefault(key, c["name"]), (c["name"],),
                              f"{name!r} is claimed by two companies")

    def test_prompt_and_schema_carry_the_whole_list(self):
        for slug in tt.TOPIC_SLUGS:
            self.assertIn(f"- {slug}: ", tt.TAG_PROMPT)
        for name in tt.COMPANY_NAMES:
            self.assertIn(name, tt.TAG_PROMPT)
        schema = tt.TAG_OUTPUT_SCHEMA["properties"]
        self.assertEqual(schema["topics"]["items"]["enum"], tt.TOPIC_SLUGS)
        self.assertEqual(schema["companies"]["items"]["enum"], tt.COMPANY_NAMES)


class Normalize(unittest.TestCase):
    def tags(self, topics, companies=(), other=()):
        return tt.normalize_tags({"topics": list(topics), "companies": list(companies),
                                  "other_companies": list(other)})

    def test_keeps_order_and_caps_at_two(self):
        self.assertEqual(self.tags(["courts", "creative", "policy"])["topics"],
                         ["courts", "creative"])

    def test_drops_unknown_and_duplicate_topics(self):
        self.assertEqual(self.tags(["Policy ", "policy", "crypto"])["topics"], ["policy"])

    def test_other_only_when_alone(self):
        self.assertEqual(self.tags(["other", "jobs"])["topics"], ["jobs"])
        self.assertEqual(self.tags(["other"])["topics"], ["other"])
        self.assertEqual(self.tags([])["topics"], ["other"])
        self.assertEqual(self.tags(["not-a-topic"])["topics"], ["other"])

    def test_unusable_answers_are_none_not_other(self):
        self.assertIsNone(tt.normalize_tags(None))
        self.assertIsNone(tt.normalize_tags([]))
        self.assertIsNone(tt.normalize_tags({"companies": []}))
        self.assertIsNone(tt.normalize_tags({"topics": "policy"}))

    def test_company_spellings_fold_to_the_canonical_name(self):
        got = self.tags(["products"], ["OpenAI"], ["Open AI", "open-ai", "ChatGPT", "OpenAI's"])
        self.assertEqual(got["companies"], ["OpenAI"])
        self.assertEqual(got["companies_other"], [])

    def test_aliases_in_other_companies_move_to_the_fixed_list(self):
        got = self.tags(["products"], [], ["Google DeepMind", "Alphabet Inc.", "Anysphere",
                                           "SoftBank Group Corp.", "Meta Platforms, Inc."])
        self.assertEqual(got["companies"], ["Google", "Cursor", "SoftBank", "Meta"])
        self.assertEqual(got["companies_other"], [])

    def test_unlisted_name_in_companies_field_is_kept_as_other(self):
        got = self.tags(["markets"], ["Nvidia", "Waymo"], [])
        self.assertEqual(got["companies"], ["Nvidia"])
        self.assertEqual(got["companies_other"], ["Waymo"])

    def test_other_companies_are_cleaned_deduplicated_and_capped(self):
        got = self.tags(["markets"], [], [" Thinking  Machines Lab ", "thinking machines lab",
                                          "Arm Holdings Plc", "", "Figure&#8217;s", "Harvey",
                                          "Lovable"])
        self.assertEqual(got["companies_other"], ["Thinking Machines Lab", "Arm", "Figure"])
        self.assertLessEqual(len(got["companies_other"]), tt.MAX_OTHER_COMPANIES)

    def test_company_cap(self):
        got = self.tags(["markets"], tt.COMPANY_NAMES[:9], [])
        self.assertEqual(got["companies"], tt.COMPANY_NAMES[:tt.MAX_COMPANIES])

    def test_missing_company_fields_are_empty_lists(self):
        got = tt.normalize_tags({"topics": ["jobs"]})
        self.assertEqual(got, {"topics": ["jobs"], "companies": [], "companies_other": []})

    def test_every_output_value_is_on_the_fixed_lists(self):
        got = self.tags(["safety", "harms"], ["Anthropic", "xAI"], ["Grok", "Mistral AI"])
        self.assertTrue(set(got["topics"]) <= set(tt.TOPIC_SLUGS))
        self.assertTrue(set(got["companies"]) <= set(tt.COMPANY_NAMES))
        self.assertEqual(got["companies"], ["Anthropic", "xAI", "Mistral"])


class Request(unittest.TestCase):
    def test_request_shape(self):
        req = tt.tag_request("Anthropic&#8217;s new model. A summary.", "claude-haiku-5-5")
        self.assertEqual(req["model"], "claude-haiku-5-5")
        self.assertEqual(req["messages"],
                         [{"role": "user", "content": "Anthropic’s new model. A summary."}])
        self.assertEqual(req["output_config"]["format"]["type"], "json_schema")
        self.assertEqual(req["output_config"]["effort"], tt.TAG_EFFORT)
        # Current models reject sampling parameters and assistant prefill.
        self.assertFalse({"temperature", "top_p", "top_k"} & set(req))
        self.assertEqual([m["role"] for m in req["messages"]], ["user"])

    def test_prompt_is_the_cached_prefix_and_headline_is_not_in_it(self):
        req = tt.tag_request("UNIQUE-HEADLINE-TEXT", cache_ttl="1h")
        (system,) = req["system"]
        self.assertEqual(system["cache_control"], {"type": "ephemeral", "ttl": "1h"})
        self.assertNotIn("UNIQUE-HEADLINE-TEXT", system["text"])
        self.assertNotIn("cache_control", tt.tag_request("x", cache=False)["system"][0])

    def test_tagging_does_not_reuse_or_alter_the_scoring_request(self):
        before = json.dumps(fb.claude_request("A headline"), sort_keys=True)
        tt.tag_request("A headline")
        self.assertEqual(before, json.dumps(fb.claude_request("A headline"), sort_keys=True))
        self.assertNotEqual(tt.TAG_PROMPT, fb.CLAUDE_SCORING_PROMPT)

    def test_parse_message(self):
        ok = message({"topics": ["policy"], "companies": ["Open AI"], "other_companies": []})
        self.assertEqual(tt.parse_tag_message(ok),
                         {"topics": ["policy"], "companies": ["OpenAI"], "companies_other": []})
        self.assertIsNone(tt.parse_tag_message(message({"topics": ["policy"]}, "refusal")))
        self.assertIsNone(tt.parse_tag_message(message({"topics": ["policy"]}, "max_tokens")))
        self.assertIsNone(tt.parse_tag_message(message("{not json")))
        self.assertIsNone(tt.parse_tag_message(
            SimpleNamespace(stop_reason="end_turn", content=[])))


class Writes(unittest.TestCase):
    RESULT = {"topics": ["policy"], "companies": ["OpenAI"], "companies_other": ["Waymo"],
              "model": "claude-opus-5-5"}

    def test_update_holds_only_the_tag_columns(self):
        update = tt.row_update(self.RESULT)
        self.assertEqual(set(update), {"topics", "companies", "companies_other", "tagged_by"})
        self.assertEqual(update["tagged_by"], "claude-opus-5-5")

    def test_update_can_never_touch_a_score_column(self):
        update = tt.row_update({**self.RESULT, "score": 0.9, "about_ai": False,
                                "rationale": "x", "scored_by": "y", "score_raw": 0.1})
        for column in ("score", "score_raw", "about_ai", "rationale", "scored_by"):
            self.assertNotIn(column, update)
        self.assertFalse(set(tt.TAG_COLUMNS) & set(tt.SCORE_COLUMNS))


class Sampling(unittest.TestCase):
    ROWS = [{"id": i, "date": f"2026-{1 + i % 6:02d}-{1 + i % 28:02d}",
             "source": f"Outlet {i % 4}", "title": f"t{i}"} for i in range(1, 601)]

    def test_deterministic_and_sized(self):
        a = tt.stratified_sample(self.ROWS, 50, seed=7)
        b = tt.stratified_sample(list(reversed(self.ROWS)), 50, seed=7)
        self.assertEqual([r["id"] for r in a], [r["id"] for r in b])
        self.assertEqual(len(a), 50)
        self.assertEqual(len({r["id"] for r in a}), 50)
        self.assertNotEqual([r["id"] for r in a],
                            [r["id"] for r in tt.stratified_sample(self.ROWS, 50, seed=8)])

    def test_spreads_over_every_month_and_outlet(self):
        picked = tt.stratified_sample(self.ROWS, 48, seed=1)
        cells = {(r["date"][:7], r["source"]) for r in picked}
        all_cells = {(r["date"][:7], r["source"]) for r in self.ROWS}
        self.assertEqual(cells, all_cells)  # 12 cells here, 4 rows from each
        self.assertEqual(len(tt.stratified_sample(self.ROWS, 10_000, seed=1)), len(self.ROWS))


class RunOutcome(unittest.TestCase):
    def test_mostly_failed(self):
        self.assertFalse(tt.mostly_failed(0, 0))     # nothing to tag
        self.assertFalse(tt.mostly_failed(15, 0))
        self.assertFalse(tt.mostly_failed(14, 1))    # one odd headline
        self.assertTrue(tt.mostly_failed(7, 7))
        self.assertTrue(tt.mostly_failed(0, 15))     # revoked key, spent credit


class SpendMath(unittest.TestCase):
    def test_cost_uses_cache_and_batch_prices(self):
        usage = SimpleNamespace(input_tokens=1_000_000, cache_read_input_tokens=1_000_000,
                                cache_creation_input_tokens=1_000_000, output_tokens=1_000_000)
        direct = tt.Spend.cost("claude-opus-5-5", usage)
        self.assertAlmostEqual(direct, 4.00 + 0.20 + 1.25 * 4.00 + 20.00)
        batch = tt.Spend.cost("claude-opus-5-5", usage, batch=True)
        self.assertAlmostEqual(batch, (4.00 + 0.20 + 2.0 * 4.00 + 20.00) / 2)
        self.assertEqual(tt.Spend.cost("some-other-model", usage), 0.0)


if __name__ == "__main__":
    unittest.main()
