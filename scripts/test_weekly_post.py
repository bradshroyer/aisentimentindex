#!/usr/bin/env python3
"""Offline tests for scripts/weekly_post.py (no network, no API key):

    python3 -m unittest scripts/test_weekly_post.py      # from the repo root
"""

import copy
import datetime as dt
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))

import weekly_post as wp  # noqa: E402

M = wp.MINUS

# Generated with Node from lib/format.ts itself:
#   [formatScore(v), formatMagnitude(v), formatScore(v, 1), formatScore(v, 4)]
JS_FORMAT = {
    0: ["+0.00", "0.00", "+0.0", "+0.0000"],
    1: ["+1.00", "1.00", "+1.0", "+1.0000"],
    -0.005: ["+0.00", "0.01", "+0.0", "−0.0050"],
    0.005: ["+0.01", "0.01", "+0.0", "+0.0050"],
    0.125: ["+0.13", "0.13", "+0.1", "+0.1250"],
    -0.125: ["−0.12", "0.13", "−0.1", "−0.1250"],
    -0.0: ["+0.00", "0.00", "+0.0", "+0.0000"],
    0.015: ["+0.02", "0.01", "+0.0", "+0.0150"],
    -0.015: ["−0.01", "0.01", "+0.0", "−0.0150"],
    1.005: ["+1.00", "1.00", "+1.0", "+1.0050"],
    -1.005: ["−1.00", "1.00", "−1.0", "−1.0050"],
    0.045: ["+0.05", "0.04", "+0.0", "+0.0450"],
    -0.045: ["−0.04", "0.04", "+0.0", "−0.0450"],
    0.0449999: ["+0.04", "0.04", "+0.0", "+0.0450"],
    -0.0449999: ["−0.04", "0.04", "+0.0", "−0.0450"],
    0.135: ["+0.14", "0.14", "+0.1", "+0.1350"],
    0.145: ["+0.14", "0.14", "+0.1", "+0.1450"],
    -0.145: ["−0.14", "0.14", "−0.1", "−0.1450"],
    0.1: ["+0.10", "0.10", "+0.1", "+0.1000"],
    -0.1: ["−0.10", "0.10", "−0.1", "−0.1000"],
    -1: ["−1.00", "1.00", "−1.0", "−1.0000"],
    0.07999: ["+0.08", "0.08", "+0.1", "+0.0800"],
    -0.0251: ["−0.03", "0.03", "+0.0", "−0.0251"],
    0.0251: ["+0.03", "0.03", "+0.0", "+0.0251"],
    -0.0049: ["+0.00", "0.00", "+0.0", "−0.0049"],
    2.675: ["+2.68", "2.67", "+2.7", "+2.6750"],
    -2.675: ["−2.67", "2.67", "−2.7", "−2.6750"],
    0.285: ["+0.28", "0.28", "+0.3", "+0.2850"],
    -0.285: ["−0.28", "0.28", "−0.3", "−0.2850"],
    0.575: ["+0.57", "0.57", "+0.6", "+0.5750"],
    -0.575: ["−0.57", "0.57", "−0.6", "−0.5750"],
    0.035: ["+0.04", "0.04", "+0.0", "+0.0350"],
    -0.035: ["−0.04", "0.04", "+0.0", "−0.0350"],
}


class FormatParity(unittest.TestCase):
    def test_matches_lib_format_ts(self):
        for v, (score2, mag, score1, score4) in JS_FORMAT.items():
            with self.subTest(v=v):
                self.assertEqual(wp.format_score(v), score2)
                self.assertEqual(wp.format_magnitude(v), mag)
                self.assertEqual(wp.format_score(v, 1), score1)
                self.assertEqual(wp.format_score(v, 4), score4)

    def test_named_edge_cases(self):
        # Math.round(-0.5) is -0, and the sign is taken after rounding: never "−0.00".
        self.assertEqual(wp.format_score(-0.005), "+0.00")
        self.assertEqual(wp.format_score(0.125), "+0.13")
        self.assertEqual(wp.format_score(-0.0), "+0.00")
        self.assertEqual(wp.format_score(-0.25), "−0.25")
        self.assertTrue(wp.format_score(-0.3).startswith("−"))  # U+2212, not a hyphen

    def test_js_round_is_not_half_even(self):
        self.assertEqual(wp.js_round(0.5), 1)
        self.assertEqual(wp.js_round(2.5), 3)       # round() would give 2
        self.assertEqual(wp.js_round(-0.5), 0)
        self.assertEqual(wp.js_round(-2.5), -2)
        self.assertEqual(wp.js_round(0.49999999999999994), 0)

    def test_pct(self):
        self.assertEqual(wp.format_pct(0.565), "56%")  # 0.565 * 100 is 56.4999... in doubles, as in JS
        self.assertEqual(wp.format_pct(92 / 241), "38%")


class Weeks(unittest.TestCase):
    def test_bounds(self):
        self.assertEqual(wp.week_bounds("2026-W48"), (dt.date(2026, 11, 23), dt.date(2026, 11, 29)))
        self.assertEqual(wp.week_bounds("2026-W01"), (dt.date(2025, 12, 29), dt.date(2026, 1, 4)))
        self.assertEqual(wp.week_id(dt.date(2026, 11, 29)), "2026-W48")
        with self.assertRaises(ValueError):
            wp.week_bounds("2026-48")


# ── Fixture: a made-up 2026-W48 and W47, plus a quiet history back to W18 ──

def day(date, mean, count, by_source, pos=None, neg=None):
    pos = count // 2 if pos is None else pos
    neg = count - pos if neg is None else neg
    return {"date": date, "mean": mean, "count": count, "pos": pos, "neg": neg,
            "neu": count - pos - neg, "by_source": by_source}


def fixture_daily():
    rows = []
    d = wp.COMPARISON_START
    while d < dt.date(2026, 11, 16):  # history: −0.05 every day
        rows.append(day(d.isoformat(), -0.05, 20, {"Bloomberg": {"mean": -0.05, "count": 20}}))
        d += dt.timedelta(days=1)
    for i in range(7):  # W47: flat 0.00
        rows.append(day((dt.date(2026, 11, 16) + dt.timedelta(days=i)).isoformat(), 0.0, 20,
                        {"TechCrunch": {"mean": 0.1, "count": 10}, "The Guardian": {"mean": -0.1, "count": 10}}))
    w48 = [
        (0.10, 40, {"TechCrunch": {"mean": 0.3, "count": 12}, "The Guardian": {"mean": -0.2, "count": 10},
                    "Bloomberg": {"mean": 0.1, "count": 18}}),
        (-0.05, 30, {"TechCrunch": {"mean": 0.0, "count": 5}, "The Guardian": {"mean": -0.3, "count": 10},
                     "Bloomberg": {"mean": 0.05, "count": 15}}),
        (0.20, 25, {"Bloomberg": {"mean": 0.2, "count": 25}}),
        (0.02, 20, {"Wired": {"mean": 0.02, "count": 1}, "Bloomberg": {"mean": 0.02, "count": 19}}),
        (-0.10, 15, {"The Guardian": {"mean": -0.1, "count": 15}}),
        (0.00, 12, {"Bloomberg": {"mean": 0.0, "count": 12}}),
        (-0.40, 4, {"VentureBeat AI": {"mean": -0.4, "count": 3}, "Wired": {"mean": -0.4, "count": 1}}),
    ]
    for i, (mean, count, bs) in enumerate(w48):
        rows.append(day((dt.date(2026, 11, 23) + dt.timedelta(days=i)).isoformat(), mean, count, bs))
    rows.append(day("2026-11-30", 0.0, 30, {}))
    rows.append(day("2026-12-01", 0.0, 30, {}))
    return rows


def hl(id_, date, source, score, title, summary="", rationale="A reason."):
    return {"id": id_, "date": date, "source": source, "score": score, "title": title, "summary": summary,
            "url": f"https://example.com/{id_}", "rationale": rationale, "about_ai": True}


def fixture_headlines():
    hs = [
        hl(1, "2026-11-23", "TechCrunch", 0.6, "OpenAI raises $40 billion in new funding round",
           "The round values the company at $300 billion."),
        hl(2, "2026-11-24", "The Guardian", -0.7, "Artists sue AI firm over training data",
           "A group of illustrators says the company copied their work without permission."),
        hl(3, "2026-11-25", "Bloomberg", -0.5, "Nvidia shares slide 5% as AI spending doubts grow"),
        hl(4, "2026-11-29", "Wired", -0.3, "GPT-5 rollout draws complaints from developers"),
        hl(5, "2026-11-27", "The Guardian", -0.6, "Teachers report rise in AI-written homework",
           "Schools say detection tools are unreliable."),
        hl(6, "2026-11-26", "Bloomberg", 0.4, "Bank adopts AI assistant for all staff"),
        hl(7, "2026-11-23", "Bloomberg", 0.02, "AI stocks end the day flat"),  # neutral: never selected
    ]
    # Six strongly positive TechCrunch stories: only PER_OUTLET_PER_SIDE survive.
    for i in range(6):
        hs.append(hl(10 + i, "2026-11-24", "TechCrunch", 0.5, f"Startup number {i} ships an AI tool"))
    return hs


SOURCES = wp.load_sources()
TODAY = dt.date(2026, 12, 2)


def fixture_facts(today=TODAY):
    return wp.build_facts("2026-W48", fixture_daily(), fixture_headlines(), SOURCES, [], today)


class BuildFacts(unittest.TestCase):
    def setUp(self):
        self.f = fixture_facts()

    def test_refuses_incomplete_weeks(self):
        # Sunday Nov 29 is the last day; on Nov 30 the last complete day is Nov 29: refuse.
        with self.assertRaises(wp.IncompleteWeek):
            fixture_facts(today=dt.date(2026, 11, 30))
        with self.assertRaises(wp.IncompleteWeek):
            wp.build_facts("2026-W49", fixture_daily(), [], SOURCES, [], TODAY)
        fixture_facts(today=dt.date(2026, 12, 1))  # one buffer day is enough

    def test_refuses_when_data_stops_short(self):
        daily = [r for r in fixture_daily() if r["date"] < "2026-11-28"]
        with self.assertRaises(wp.IncompleteWeek):
            wp.build_facts("2026-W48", daily, [], SOURCES, [], TODAY)

    def test_bounds_and_days(self):
        f = self.f
        self.assertEqual((f["start"], f["end"]), ("2026-11-23", "2026-11-29"))
        self.assertEqual([d["weekday"] for d in f["days"]], wp.WEEKDAYS)
        self.assertEqual(f["low_volume_days"], ["2026-11-29"])
        self.assertEqual(f["days"][0]["mean_display"], "+0.10")
        self.assertEqual(f["days"][1]["mean_display"], f"{M}0.05")

    def test_week_mean_is_headline_weighted_from_daily_scores(self):
        w = [(0.10, 40), (-0.05, 30), (0.20, 25), (0.02, 20), (-0.10, 15), (0.00, 12), (-0.40, 4)]
        expected = sum(m * c for m, c in w) / sum(c for _, c in w)
        self.assertAlmostEqual(self.f["index"]["mean"], round(expected, 4))
        self.assertEqual(self.f["index"]["count"], 146)
        self.assertEqual(self.f["prior_week"]["mean_display"], "+0.00")
        self.assertEqual(self.f["change"]["direction"], "up")
        self.assertEqual(self.f["change"]["delta_display"], wp.format_score(expected))

    def test_flat_band(self):
        daily = fixture_daily()
        for r in daily:  # make W48 sit 0.01 above W47
            if "2026-11-23" <= r["date"] <= "2026-11-29":
                r["mean"] = 0.01
        f = wp.build_facts("2026-W48", daily, [], SOURCES, [], TODAY)
        self.assertEqual(f["change"]["direction"], "flat")

    def test_outlets(self):
        names = [o["source"] for o in self.f["outlets"]]
        self.assertNotIn("VentureBeat AI", names)   # retired
        self.assertNotIn("Wired", names)            # 2 headlines in by_source: under MIN_OUTLET
        self.assertEqual(names, sorted(names, key=lambda n: -next(o["mean"] for o in self.f["outlets"]
                                                                   if o["source"] == n)))
        tc = next(o for o in self.f["outlets"] if o["source"] == "TechCrunch")
        self.assertEqual(tc["count"], 17)
        self.assertEqual(tc["prior_mean_display"], "+0.10")

    def test_headline_selection(self):
        ids = [h["id"] for h in self.f["headlines"]]
        self.assertNotIn(7, ids)  # neutral
        tc_pos = [h for h in self.f["headlines"] if h["source"] == "TechCrunch" and h["score"] > 0]
        self.assertEqual(len(tc_pos), wp.PER_OUTLET_PER_SIDE)
        self.assertTrue(next(h for h in self.f["headlines"] if h["id"] == 4)["low_volume_day"])

    def test_deltas_add_up_on_the_page(self):
        # W48 pilot: TechCrunch +0.0679 vs +0.1138. The raw difference (−0.0459)
        # shows −0.05; a reader subtracting +0.11 from +0.07 gets −0.04.
        self.assertEqual(wp.shown_delta(0.0679, 0.1138), -0.04)
        self.assertEqual(wp.format_score(wp.shown_delta(0.0679, 0.1138)), f"{M}0.04")
        for o in self.f["outlets"]:
            if o.get("prior_mean_display"):
                cur, prior = (int(x.replace(M, "-").replace(".", "")) for x in
                              (o["mean_display"], o["prior_mean_display"]))
                self.assertEqual(o["delta_display"], wp.format_score((cur - prior) / 100), o["source"])

    def test_week_direction_uses_shown_values(self):
        # Live W47 after the dedupe: +0.0040 vs −0.0136. Raw change 0.0176; shown
        # +0.00 vs −0.01, so the page says up 0.01, which is flat.
        daily = fixture_daily()
        for r in daily:
            if "2026-11-16" <= r["date"] <= "2026-11-22":
                r["mean"] = -0.0136
            if "2026-11-23" <= r["date"] <= "2026-11-29":
                r["mean"] = 0.004
        f = wp.build_facts("2026-W48", daily, [], SOURCES, [], TODAY)
        self.assertEqual(f["change"]["delta_display"], "+0.01")
        self.assertEqual(f["change"]["direction"], "flat")
        for r in daily:
            if "2026-11-23" <= r["date"] <= "2026-11-29":
                r["mean"] = 0.006  # shows +0.01: up 0.02, no longer flat
        f = wp.build_facts("2026-W48", daily, [], SOURCES, [], TODAY)
        self.assertEqual(f["change"]["direction"], "up")

    def test_every_solid_day_gets_a_headline_per_side(self):
        rows = [hl(100 + i, "2026-11-23", f"Outlet {i}", -0.9, f"Big story {i}") for i in range(20)]
        rows.append(hl(200, "2026-11-24", "Outlet 0", -0.2, "A milder Tuesday story"))
        rows.append(hl(201, "2026-11-29", "Outlet 1", -0.3, "A Sunday story"))
        plain = [h["id"] for h in wp._select_headlines(rows)]
        self.assertNotIn(200, plain)  # crowded out by Monday's big story
        ids = [h["id"] for h in wp._select_headlines(rows, ("2026-11-23", "2026-11-24"))]
        self.assertIn(200, ids)
        self.assertNotIn(201, ids)  # Sunday wasn't passed as a solid day
        self.assertEqual(len(ids), wp.HEADLINES_PER_SIDE)

    def test_per_day_pick_respects_the_outlet_cap(self):
        rows = [hl(300 + i, "2026-11-23", "TechCrunch", -0.9, f"TC story {i}") for i in range(3)]
        rows.append(hl(310, "2026-11-24", "TechCrunch", -0.5, "Fourth TechCrunch story"))
        rows.append(hl(311, "2026-11-24", "Wired", -0.2, "Wired Tuesday story"))
        ids = [h["id"] for h in wp._select_headlines(rows, ("2026-11-23", "2026-11-24"))]
        self.assertEqual(sum(1 for i in ids if 300 <= i <= 310), wp.PER_OUTLET_PER_SIDE)
        self.assertIn(311, ids)

    def test_allowed_numbers(self):
        a = set(self.f["allowed_numbers"])
        for v in ("+0.10", f"{M}0.05", "+0.20", "146", "13", "0.02", self.f["index"]["mean_display"],
                  self.f["change"]["magnitude_display"]):
            self.assertIn(v, a)
        self.assertFalse(any(x.startswith("-") for x in a))

    def test_comparisons(self):
        ids = {c["id"]: c for c in self.f["comparisons"]}
        self.assertEqual(ids["highest_day"]["subjects"][0], "Wednesday")   # +0.20
        self.assertEqual(ids["lowest_day"]["subjects"][0], "Friday")       # Sunday is low volume
        self.assertEqual(ids["most_positive_outlet"]["subjects"], ["TechCrunch"])
        self.assertEqual(ids["most_critical_outlet"]["subjects"], ["The Guardian"])
        # History reads +0.05 every week and W47 +0.00, so W48 (+0.07) is the
        # highest of all weeks since W18.
        self.assertIn("highest_week_in_window", ids)

    def test_display_ties_are_not_superlatives(self):
        daily = fixture_daily()
        for r in daily:
            if r["date"] == "2026-11-25":
                r["mean"] = 0.104  # shows +0.10, same as Monday
            if r["date"] == "2026-11-23":
                r["mean"] = 0.101
        f = wp.build_facts("2026-W48", daily, [], SOURCES, [], TODAY)
        self.assertNotIn("highest_day", {c["id"] for c in f["comparisons"]})

    def test_prompt_view_has_no_raw_floats_or_urls(self):
        v = wp.prompt_view(self.f)
        self.assertNotIn("mean", v["index"])
        self.assertNotIn("delta", v["change"])
        self.assertNotIn("delta_raw", v["change"])
        self.assertNotIn("score", v["headlines"][0])
        self.assertNotIn("url", v["headlines"][0])
        self.assertIn("score_display", v["headlines"][0])


# ── Validator ──

FILLER = ("Coverage across the outlets in the index split between deals and disputes, and the scoring "
          "model read most of it as mildly negative or mildly positive rather than strongly either way. ")


def good_post(f):
    idx, ch, pw = f["index"], f["change"], f["prior_week"]
    return {
        "title": "AI coverage brightens on funding news",
        "dek": f"The index read {idx['mean_display']} for {f['week']}, up {ch['magnitude_display']} "
               f"from {pw['mean_display']} the week before.",
        "direction": ch["direction"],
        "sections": [
            {"heading": "Funding news",
             "body": ("TechCrunch reported that “OpenAI raises $40 billion in new funding round”, and the "
                      "summary put the company's value at $300 billion. Among outlets with at least 10 "
                      "headlines this week, TechCrunch was the most positive (+0.21). " + FILLER * 3),
             "cites": [1]},
            {"heading": "Lawsuits and classrooms",
             "body": ("The Guardian carried a suit from artists over training data and a report on "
                      "AI-written homework. Among outlets with at least 10 headlines this week, The Guardian "
                      f"was the most critical ({M}0.19). " + FILLER * 3),
             "cites": [2, 5]},
            {"heading": "Day by day",
             "body": ("Wednesday had the week's highest daily reading (+0.20), and Friday the lowest "
                      f"({M}0.10). Bloomberg reported that “Nvidia shares slide 5% as AI spending doubts "
                      "grow”. " + FILLER * 3),
             "cites": [3, 6]},
        ],
        "picks": [{"id": 1, "why": "A large funding deal."}, {"id": 2, "why": "A test case for training data."},
                  {"id": 5, "why": "What schools are seeing."}],
    }


class Validate(unittest.TestCase):
    def setUp(self):
        self.f = fixture_facts()
        self.post = good_post(self.f)

    def failures(self, post):
        return wp.validate(post, self.f)

    def assertFails(self, post, check, contains=""):
        fs = self.failures(post)
        hits = [x for x in fs if x.startswith(check + ":") and contains in x]
        self.assertTrue(hits, f"expected a {check!r} failure containing {contains!r}; got {fs}")

    def test_good_post_passes(self):
        # Sanity on the fixture's numbers the good post hard-codes.
        outlets = {o["source"]: o["mean_display"] for o in self.f["outlets"]}
        self.assertEqual(outlets["TechCrunch"], "+0.21")
        self.assertEqual(outlets["The Guardian"], f"{M}0.19")
        self.assertEqual(self.failures(self.post), [])

    def edit(self, section, old, new):
        p = copy.deepcopy(self.post)
        key = "dek" if section == "dek" else None
        if key:
            self.assertIn(old, p[key])
            p[key] = p[key].replace(old, new)
        else:
            self.assertIn(old, p["sections"][section]["body"])
            p["sections"][section]["body"] = p["sections"][section]["body"].replace(old, new)
        return p

    def test_number_not_in_facts(self):
        self.assertFails(self.edit(2, "(+0.20)", "(+0.33)"), "numbers", "+0.33")

    def test_unsigned_score(self):
        # A reading must carry its sign; only change magnitudes ("up 0.03") are unsigned.
        self.assertFails(self.edit(2, "(+0.20)", "(0.20)"), "numbers", "'0.20'")

    def test_hyphen_minus(self):
        self.assertFails(self.edit(1, f"{M}0.19", "-0.20"), "numbers", "hyphen")

    def test_figure_not_in_cited_headline(self):
        self.assertFails(self.edit(0, "$300 billion", "$500 billion"), "numbers", "500")

    def test_date_outside_window(self):
        self.assertFails(self.edit(2, "Wednesday had", "On October 3, Wednesday had"), "numbers", "October 3")

    def test_uncited_section(self):
        p = copy.deepcopy(self.post)
        p["sections"][2]["cites"] = []
        self.assertFails(p, "citations", "cites no headline")

    def test_causal_title_dek_and_heading(self):
        for field, text, word in (("title", "Funding news lifts the week", "lifts"),
                                  ("dek", "Lawsuits outweighed funding news.", "outweighed")):
            p = copy.deepcopy(self.post)
            p[field] = text
            self.assertFails(p, "causal", word)
        p = copy.deepcopy(self.post)
        p["sections"][1]["heading"] = "What pulled it down"
        self.assertFails(p, "causal", "pulled")

    def test_title_and_dek_must_not_join_the_reading_to_stories(self):
        # Wordings the 2026 backfill let through: no listed verb, same claim.
        dek = self.post["dek"]
        for field, text, word in (
                ("dek", dek[:-1] + ", as funding news sat beside lawsuits.", "'as'"),
                ("dek", dek[:-1] + ", as coverage moved from funding to lawsuits.", "'as'"),
                ("title", "Index edges up as AI earnings run beside job stories", "'as'"),
                ("title", "AI coverage holds at +0.07 amid chip deals", "'amid'"),
                ("title", "Election week coverage turns AI index slightly negative", "turns AI index"),
                ("dek", dek + " A late selloff left the index short of its high.", "left the index")):
            p = copy.deepcopy(self.post)
            p[field] = text
            self.assertFails(p, "causal", word)

    def test_as_in_a_comparison_or_about_time_is_not_causal(self):
        dek = self.post["dek"]
        for field, text in (
                ("dek", dek[:-1] + "; its headlines included funding rounds as well as lawsuits."),
                ("dek", dek + " Daily readings went as low as " + M + "0.10 as the week went on."),
                ("dek", dek + " Readings turned negative late in the week."),
                ("dek", "The AI Sentiment Index read +0.07 this week, not the same +0.04 as the week before."),
                ("title", "Funding rounds, a lawsuit and AI as a homework tool")):
            p = copy.deepcopy(self.post)
            p[field] = text
            self.assertEqual([x for x in self.failures(p) if x.startswith("causal")], [], text)

    def test_causal_body(self):
        for sentence, word in (("Dell's forecast lifted Tuesday's reading.", "lifted Tuesday"),
                               ("Its lawsuit offset part of the funding news.", "offset"),
                               ("Market coverage set part of the tone.", "set part of the tone"),
                               (f"Wednesday read {M}0.05 as Bloomberg reported a chip slide.",
                                "as Bloomberg reported")):
            p = copy.deepcopy(self.post)
            p["sections"][2]["body"] += " " + sentence
            self.assertFails(p, "causal", word)

    def test_story_verbs_are_not_causal(self):
        p = copy.deepcopy(self.post)
        p["sections"][1]["body"] += (" The Guardian reported that artists pushed for new rules. "
                                     "Bloomberg covered the chip slide, which drove shares lower.")
        self.assertEqual(self.failures(p), [])

    def test_numbers_only_section_may_go_uncited(self):
        p = copy.deepcopy(self.post)
        p["sections"].insert(0, {"heading": "The week's reading", "cites": [], "body": (
            f"The index read {self.f['index']['mean_display']} for the week, up "
            f"{self.f['change']['magnitude_display']} from {self.f['prior_week']['mean_display']}. "
            "Wednesday had the week's highest daily reading (+0.20).")})
        for s in p["sections"][1:]:
            s["body"] = s["body"].replace(FILLER * 3, FILLER * 2)
        self.assertEqual(self.failures(p), [])

    def test_uncited_section_must_not_describe_stories(self):
        for extra in (" Coverage ran from lawsuits to funding rounds.", " Bloomberg reported a slide.",
                      " “Artists sue AI firm over training data”."):
            p = copy.deepcopy(self.post)
            p["sections"][2]["cites"] = []
            p["sections"][2]["body"] = "Wednesday had the week's highest daily reading (+0.20)." + extra
            self.assertFails(p, "citations", "cites no headline")

    def test_some_section_must_cite(self):
        p = copy.deepcopy(self.post)
        for s in p["sections"]:
            s["cites"] = []
            s["body"] = "Wednesday had the week's highest daily reading (+0.20). " + FILLER * 4
        self.assertFails(p, "citations", "no section cites")

    def test_unknown_citation(self):
        p = copy.deepcopy(self.post)
        p["sections"][0]["cites"] = [1, 999]
        self.assertFails(p, "citations", "999")

    def test_quote_must_match_cited_row(self):
        self.assertFails(self.edit(0, "raises $40 billion", "raised $40 billion"), "quotes")

    def test_quote_from_uncited_headline(self):
        p = copy.deepcopy(self.post)
        p["sections"][0]["body"] += " “Artists sue AI firm over training data”."
        self.assertFails(p, "quotes")

    def test_outlet_alias(self):
        self.assertFails(self.edit(1, "The Guardian carried", "The New York Times carried"), "outlets",
                         "NYT Technology")

    def test_retired_outlet(self):
        p = copy.deepcopy(self.post)
        p["sections"][1]["body"] += " VentureBeat AI was quiet."
        self.assertFails(p, "outlets", "retired")

    def test_unlisted_outlet(self):
        p = copy.deepcopy(self.post)
        p["sections"][1]["body"] += " NPR Technology was quiet."
        self.assertFails(p, "outlets", "NPR Technology")

    def test_superlative_not_precomputed(self):
        self.assertFails(self.edit(0, "TechCrunch was the most positive (+0.21)",
                                   "Bloomberg was the most positive (+0.21)"), "superlatives")

    def test_since_comparison_may_name_its_reference_date(self):
        c = next(c for c in self.f["comparisons"] if c["id"] == "highest_week_in_window")
        p = copy.deepcopy(self.post)
        p["sections"][0]["body"] += (f" This week's reading ({c['values'][0]}) is the highest of the "
                                     f"{c['numbers'][0]} weeks since April 27.")
        self.assertEqual(self.failures(p), [])
        p["sections"][0]["body"] += " Coverage on April 28 was quiet."
        self.assertFails(p, "numbers", "April 28")

    def test_record_is_never_allowed(self):
        p = copy.deepcopy(self.post)
        p["sections"][0]["body"] += " It was a record week for funding."
        self.assertFails(p, "superlatives", "record")

    def test_low_volume_day(self):
        p = copy.deepcopy(self.post)
        p["sections"][2]["body"] += " Sunday was quiet."
        self.assertFails(p, "low-volume", "Sunday")
        p = copy.deepcopy(self.post)
        p["sections"][2]["body"] += " Coverage thinned on Nov 29."
        self.assertFails(p, "low-volume")

    def test_week_range_is_not_a_low_volume_mention(self):
        for rng in ("Nov 23 – Nov 29", "November 23 to November 29, 2026", "Nov 23–29"):
            p = copy.deepcopy(self.post)
            p["dek"] = p["dek"].replace(f"for {self.f['week']}", f"for {rng}")
            self.assertEqual(self.failures(p), [], rng)

    def test_direction_field(self):
        p = copy.deepcopy(self.post)
        p["direction"] = "down"
        self.assertFails(p, "direction")

    def test_direction_words_in_title(self):
        p = copy.deepcopy(self.post)
        p["title"] = "AI coverage fell back"
        self.assertFails(p, "direction", "fell")

    def test_length(self):
        p = copy.deepcopy(self.post)
        for s in p["sections"]:
            s["body"] = s["body"].replace(FILLER * 3, "")
        self.assertFails(p, "length")
        p = copy.deepcopy(self.post)
        p["sections"][0]["body"] += FILLER * 20
        self.assertFails(p, "length")

    def test_one_section_must_not_run_long(self):
        # A 175+ word paragraph was a run of 11-14 stories in every backfill case.
        def words(sec):
            return len(sec["body"].split())
        p = copy.deepcopy(self.post)
        p["sections"][1]["body"] += " more" * (wp.SECTION_WORDS_MAX - words(p["sections"][1]))
        self.assertEqual(words(p["sections"][1]), wp.SECTION_WORDS_MAX)
        self.assertEqual(self.failures(p), [])
        p["sections"][1]["body"] += " more"
        self.assertFails(p, "density", "section 2")
        self.assertEqual(len(self.failures(p)), 1)

    def test_picks(self):
        p = copy.deepcopy(self.post)
        p["picks"] = p["picks"][:2]
        self.assertFails(p, "picks")
        p = copy.deepcopy(self.post)
        p["picks"][2]["id"] = 4242
        self.assertFails(p, "picks", "4242")


# ── First RSS-only week: no comparison with the partly backfilled week before ──

def daily_with_w17():
    """The fixture history plus a loud W17 (+0.37, 31 a day) that must never show."""
    rows = [day((dt.date(2026, 4, 20) + dt.timedelta(days=i)).isoformat(), 0.37, 31,
                {"Bloomberg": {"mean": 0.37, "count": 31}}) for i in range(7)]
    return rows + fixture_daily()


def w18_headlines():
    return [
        hl(501, "2026-04-27", "Bloomberg", 0.6, "Chipmaker opens a new AI plant"),
        hl(502, "2026-04-28", "Bloomberg", -0.6, "Court takes up an AI copyright case"),
        hl(503, "2026-04-30", "Bloomberg", 0.5, "Bank adopts AI assistant for all staff"),
    ]


def w18_facts():
    return wp.build_facts("2026-W18", daily_with_w17(), w18_headlines(), SOURCES, [], TODAY)


def w18_post(f):
    return {
        "title": "AI coverage in the first RSS-only week",
        "dek": f"The index read {f['index']['mean_display']} for {f['week']} across "
               f"{f['index']['count']} headlines.",
        "direction": f["change"]["direction"],
        "sections": [
            {"heading": "Chips and courts",
             "body": ("Bloomberg reported a chipmaker opening a new AI plant and a court taking up an AI "
                      "copyright case. " + FILLER * 4),
             "cites": [501, 502]},
            {"heading": "Banks",
             "body": "Bloomberg reported a bank adopting an AI assistant for all staff. " + FILLER * 4,
             "cites": [503]},
        ],
        "picks": [{"id": 501, "why": "A new plant."}, {"id": 502, "why": "A copyright test."},
                  {"id": 503, "why": "A wide rollout."}],
    }


class FirstWeek(unittest.TestCase):
    def setUp(self):
        self.f = w18_facts()

    def test_w18_has_no_prior_week_comparison(self):
        f = self.f
        self.assertEqual(f["start"], wp.COMPARISON_START.isoformat())
        self.assertEqual(f["prior_week"]["week"], "2026-W17")
        self.assertIs(f["prior_week"]["comparable"], False)
        for k in ("count", "mean", "mean_display"):
            self.assertIsNone(f["prior_week"][k], k)
        ch = f["change"]
        for k in ("delta", "delta_raw", "delta_display", "magnitude_display"):
            self.assertNotIn(k, ch)
        self.assertEqual(ch["direction"], "flat")
        self.assertEqual(ch["note"], "no prior-week comparison")
        self.assertIn("2026-W17", ch["reason"])

    def test_w17_figures_never_reach_the_facts(self):
        f = self.f
        self.assertTrue(f["outlets"])
        for o in f["outlets"]:
            for k in ("prior_count", "prior_mean", "prior_mean_display", "delta", "delta_display",
                      "magnitude_display"):
                self.assertNotIn(k, o, o["source"])
        self.assertNotIn("biggest_outlet_move", {c["id"] for c in f["comparisons"]})
        self.assertFalse([c for c in f["comparisons"] if "since" in c["terms"]])
        a = set(f["allowed_numbers"])
        for v in ("+0.37", "0.42", f"{M}0.42", "217", "31"):  # W17's reading, the change, its counts
            self.assertNotIn(v, a)
        blob = json.dumps(wp.prompt_view(f), ensure_ascii=False)
        self.assertNotIn("+0.37", blob)
        self.assertNotIn("217", blob)

    def test_w19_compares_with_w18(self):
        daily = daily_with_w17()
        for r in daily:
            if "2026-05-04" <= r["date"] <= "2026-05-10":
                r["mean"] = 0.05
        f = wp.build_facts("2026-W19", daily, [], SOURCES, [], TODAY)
        self.assertEqual(f["prior_week"]["week"], "2026-W18")
        self.assertNotIn("comparable", f["prior_week"])
        self.assertEqual(f["prior_week"]["mean_display"], f"{M}0.05")
        self.assertEqual(f["change"]["delta_display"], "+0.10")
        self.assertEqual(f["change"]["direction"], "up")
        self.assertEqual(f["outlets"][0]["prior_count"], 140)

    def test_missing_prior_data_keeps_its_own_note(self):
        daily = [r for r in fixture_daily() if not "2026-11-16" <= r["date"] <= "2026-11-22"]
        f = wp.build_facts("2026-W48", daily, [], SOURCES, [], TODAY)
        self.assertEqual(f["change"]["note"], "no prior-week data")
        self.assertEqual(f["prior_week"]["count"], 0)
        self.assertNotIn("comparable", f["prior_week"])

    def test_note_without_a_comparison_passes(self):
        self.assertEqual(wp.validate(w18_post(self.f), self.f), [])

    def test_note_must_not_compare_with_an_earlier_week(self):
        for extra in ("That was up from the week before.", "The index was flat.",
                      "The index held at that level.", "W17 read differently.",
                      "The prior week's coverage was thinner."):
            p = w18_post(self.f)
            p["sections"][1]["body"] += " " + extra
            fs = wp.validate(p, self.f)
            self.assertTrue([x for x in fs if x.startswith("prior-week:")], (extra, fs))
        p = w18_post(self.f)
        p["dek"] += " It was little changed, the index showed."
        self.assertTrue([x for x in wp.validate(p, self.f) if x.startswith("prior-week: dek")])

    def test_prior_week_wording_is_fine_when_there_is_a_comparison(self):
        f = fixture_facts()
        p = good_post(f)  # its dek says "the week before"
        p["sections"][0]["body"] += " The index was not flat."
        self.assertEqual(wp.validate(p, f), [])

    def test_markdown_omits_the_prior_week(self):
        record = fake_record("2026-W18", self.f, w18_post(self.f), dt.datetime(2026, 12, 2, 18, 0, 0))
        md = wp.render_markdown(record)
        self.assertIn("index −0.05 (no prior-week comparison) · 140 headlines", md)
        self.assertIn("Week: −0.05 over 140 headlines; no prior-week comparison.", md)
        self.assertIn("| Bloomberg | −0.05 | 140 | — |", md)
        self.assertNotIn("W17", md)
        self.assertNotIn("+0.37", md)


# ── Retrospective labelling ──

def fake_record(week, facts, post, generated, status="DRAFT"):
    result = {"status": status, "post": post, "failures": [], "attempts": [{"attempt": 1, "failures": []}],
              "calls": [{"attempt": 1, "model": "claude-opus-5-5", "usage": {"input_tokens": 10,
                                                                             "output_tokens": 5}}],
              "total_cost_usd": 0.1}
    return wp.make_record(week, result, facts, 0.75, "2026-12-02T17:00:00+00:00", generated)


class Retrospective(unittest.TestCase):
    END = dt.date(2026, 11, 29)  # Sunday of 2026-W48

    def test_threshold_is_more_than_14_days_after_the_week_ended(self):
        self.assertEqual(wp.RETROSPECTIVE_AFTER_DAYS, 14)
        for days in (1, 3, 14):
            self.assertEqual(wp.retrospective_fields(self.END, self.END + dt.timedelta(days=days)), {}, days)
        got = wp.retrospective_fields(self.END, self.END + dt.timedelta(days=15))
        self.assertEqual(got, {"retrospective": True, "written_on": "2026-12-14",
                               "retrospective_note": "Written on December 14, 2026 from that week's data, "
                                                     "not at the time."})

    def test_note_written_at_the_time_is_unchanged(self):
        f = fixture_facts()
        record = fake_record("2026-W48", f, good_post(f), dt.datetime(2026, 12, 2, 17, 26, 50,
                                                                      tzinfo=dt.timezone.utc))
        for k in ("retrospective", "written_on", "retrospective_note"):
            self.assertNotIn(k, record)
        self.assertEqual(list(record)[:5], ["week", "status", "label", "published", "post"])
        self.assertEqual(record["provenance"]["generated_at"], "2026-12-02T17:26:50+00:00")
        md = wp.render_markdown(record)
        self.assertEqual(md.splitlines()[:3], [wp.DRAFT_LINE, "", "# " + record["post"]["title"]])
        self.assertNotIn("Written on", md)
        self.assertNotIn("not at the time", md)

    def test_backfilled_note_says_so_in_json_and_markdown(self):
        f = w18_facts()
        record = fake_record("2026-W18", f, w18_post(f), dt.datetime(2026, 12, 2, 18, 0, 0,
                                                                     tzinfo=dt.timezone.utc))
        self.assertIs(record["retrospective"], True)
        self.assertEqual(record["written_on"], "2026-12-02")
        self.assertEqual(record["label"], wp.DRAFT_LINE)
        self.assertIs(record["published"], False)
        json.dumps(record)  # still plain JSON
        md = wp.render_markdown(record)
        self.assertEqual(md.splitlines()[:4], [
            wp.DRAFT_LINE, "",
            "Written on December 2, 2026 from that week's data, not at the time.", ""])
        self.assertEqual(md.splitlines()[4], "# " + record["post"]["title"])

    def test_label_survives_a_needs_edit_draft_with_no_post(self):
        f = w18_facts()
        record = fake_record("2026-W18", f, None, dt.datetime(2026, 12, 2, 18, 0, 0), status="NEEDS EDIT")
        record["failures"] = ["model: stopped early (refusal); no usable draft"]
        lines = wp.render_markdown(record).splitlines()
        self.assertEqual(lines[0], wp.DRAFT_LINE)
        self.assertEqual(lines[2], "Written on December 2, 2026 from that week's data, not at the time.")
        self.assertIn("NEEDS EDIT", lines[4])

    def test_written_date_is_the_real_one_not_the_week(self):
        # 15 days after W46 ended (Nov 15) is Nov 30: W46 written on Dec 2 is retrospective,
        # W47 (ended Nov 22) and W48 (ended Nov 29) written the same day are not.
        written = dt.date(2026, 12, 2)
        self.assertTrue(wp.retrospective_fields(wp.week_bounds("2026-W46")[1], written))
        self.assertEqual(wp.retrospective_fields(wp.week_bounds("2026-W47")[1], written), {})
        self.assertEqual(wp.retrospective_fields(wp.week_bounds("2026-W48")[1], written), {})

    def test_record_without_the_note_text_still_renders_it(self):
        f = w18_facts()
        record = fake_record("2026-W18", f, w18_post(f), dt.datetime(2026, 12, 2, 18, 0, 0))
        del record["retrospective_note"]
        self.assertIn("Written on December 2, 2026 from that week's data, not at the time.",
                      wp.render_markdown(record).splitlines()[2])


# ── Drift check ──

class EarlierRuns(unittest.TestCase):
    def setUp(self):
        self.f = fixture_facts()
        self.new = fake_record("2026-W48", self.f, good_post(self.f), dt.datetime(2026, 12, 2, 20, 0))

    def test_first_draft_lists_none(self):
        r = wp.carry_earlier_runs(copy.deepcopy(self.new), None, "regenerated")
        self.assertEqual(r, self.new)
        self.assertNotIn("Earlier run", wp.render_markdown(r))

    def test_replaced_draft_keeps_its_cost_and_reason(self):
        old = fake_record("2026-W48", self.f, good_post(self.f), dt.datetime(2026, 12, 2, 17, 0))
        r = wp.carry_earlier_runs(copy.deepcopy(self.new), old, "review: the dek misread Friday")
        runs = r["provenance"]["earlier_runs"]
        self.assertEqual(runs, [{"generated_at": "2026-12-02T17:00:00", "status": "DRAFT",
                                 "total_cost_usd": 0.1, "reason": "review: the dek misread Friday"}])
        self.assertEqual(r["provenance"]["week_spend_usd"], 0.2)
        self.assertEqual(r["provenance"]["total_cost_usd"], 0.1)  # this run's own cost is unchanged
        md = wp.render_markdown(r)
        self.assertIn("- Earlier run, discarded (2026-12-02T17:00:00, DRAFT, $0.1000): review: the dek "
                      "misread Friday", md)
        self.assertIn("- Spend on this week including discarded runs: $0.2000", md)

    def test_a_third_run_keeps_both(self):
        old = fake_record("2026-W48", self.f, good_post(self.f), dt.datetime(2026, 12, 2, 17, 0))
        mid = wp.carry_earlier_runs(copy.deepcopy(self.new), old, "first")
        r = wp.carry_earlier_runs(copy.deepcopy(self.new), mid, "second")
        self.assertEqual([x["reason"] for x in r["provenance"]["earlier_runs"]], ["first", "second"])
        self.assertAlmostEqual(r["provenance"]["week_spend_usd"], 0.3)


class Drift(unittest.TestCase):
    def setUp(self):
        self.f = fixture_facts()
        self.record = {"week": "2026-W48", "facts": self.f, "post": good_post(self.f)}

    def test_unchanged_data_passes(self):
        self.assertEqual(wp.drift(self.record, fixture_facts(), fixture_headlines()), [])

    def test_rescored_day_and_deleted_headline(self):
        daily = fixture_daily()
        for r in daily:
            if r["date"] == "2026-11-25":
                r["mean"], r["count"] = 0.17, 23
        hs = [h for h in fixture_headlines() if h["id"] != 2]
        live = wp.build_facts("2026-W48", daily, hs, SOURCES, [], TODAY)
        out = wp.drift(self.record, live, hs)
        self.assertTrue(any(x.startswith("Wed Nov 25 mean_display: +0.20 -> +0.17") for x in out), out)
        self.assertTrue(any(x.startswith("Wed Nov 25 count") for x in out), out)
        self.assertTrue(any("headline 2 " in x and "no longer on the site" in x for x in out), out)
        self.assertTrue(any(x.startswith("comparison no longer holds") for x in out), out)

    def test_rescored_cited_headline(self):
        hs = fixture_headlines()
        next(h for h in hs if h["id"] == 1)["score"] = 0.3
        out = wp.drift(self.record, fixture_facts(), hs)
        self.assertEqual(out, ["headline 1 score: +0.60 -> +0.30"])

    def test_invisible_change_passes(self):
        daily = fixture_daily()
        for r in daily:
            if r["date"] == "2026-11-25":
                r["mean"] = 0.2004  # still shows +0.20
        live = wp.build_facts("2026-W48", daily, fixture_headlines(), SOURCES, [], TODAY)
        self.assertEqual(wp.drift(self.record, live, fixture_headlines()), [])


# ── Generation, with a fake client ──

def response(post=None, stop="end_turn", text=None, inp=10000, out=2000):
    body = text if text is not None else json.dumps(post)
    return SimpleNamespace(
        content=[SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=body)],
        stop_reason=stop, model="claude-opus-5-5", _request_id="req_test",
        usage=SimpleNamespace(input_tokens=inp, output_tokens=out, cache_creation_input_tokens=0,
                              cache_read_input_tokens=0))


class FakeClient:
    def __init__(self, responses):
        self.responses = list(responses)
        self.requests = []
        self.messages = self

    def create(self, **kwargs):
        self.requests.append(copy.deepcopy(kwargs))
        return self.responses.pop(0)


class Generate(unittest.TestCase):
    def setUp(self):
        self.f = fixture_facts()
        self.good = good_post(self.f)
        self.bad = copy.deepcopy(self.good)
        self.bad["direction"] = "down"

    def test_request_shape(self):
        c = FakeClient([response(self.good)])
        r = wp.generate(self.f, c, log=lambda *_: None)
        req = c.requests[0]
        self.assertEqual(r["status"], "DRAFT")
        self.assertEqual(req["model"], "claude-opus-5-5")
        self.assertEqual(req["max_tokens"], wp.MAX_TOKENS)
        self.assertEqual(req["output_config"]["format"]["type"], "json_schema")
        self.assertNotIn("temperature", req)
        self.assertEqual(req["messages"][-1]["role"], "user")  # no prefill
        self.assertIn("<week_facts>", req["messages"][0]["content"])
        self.assertAlmostEqual(r["total_cost_usd"], 0.08)

    def test_retry_then_pass(self):
        c = FakeClient([response(self.bad), response(self.good)])
        r = wp.generate(self.f, c, log=lambda *_: None)
        self.assertEqual(r["status"], "DRAFT")
        self.assertEqual(len(r["calls"]), 2)
        self.assertAlmostEqual(r["total_cost_usd"], 0.16)  # the retry is counted
        retry = c.requests[1]["messages"]
        self.assertEqual([m["role"] for m in retry], ["user", "assistant", "user"])
        self.assertIn("direction", retry[-1]["content"])

    def test_two_failures_need_edit(self):
        c = FakeClient([response(self.bad), response(self.bad)])
        r = wp.generate(self.f, c, log=lambda *_: None)
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertTrue(r["failures"])
        self.assertEqual(len(r["attempts"]), 2)

    def test_refusal_and_bad_json(self):
        c = FakeClient([response(stop="refusal", text=""), response(text="{not json")])
        r = wp.generate(self.f, c, log=lambda *_: None)
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertIn("stopped early", r["attempts"][0]["failures"][0])
        self.assertIn("not valid JSON", r["failures"][0])

    def test_spend_cap_stops_before_calling(self):
        c = FakeClient([response(self.good)])
        with self.assertRaises(wp.SpendCapReached):
            wp.generate(self.f, c, spend_cap=0.10, log=lambda *_: None)
        self.assertEqual(c.requests, [])

    def test_spend_cap_stops_the_retry(self):
        c = FakeClient([response(self.bad, out=7000), response(self.good)])
        with self.assertRaises(wp.SpendCapReached):
            wp.generate(self.f, c, spend_cap=0.30, log=lambda *_: None)
        self.assertEqual(len(c.requests), 1)

    def test_markdown_draft_line(self):
        c = FakeClient([response(self.bad), response(self.bad)])
        r = wp.generate(self.f, c, log=lambda *_: None)
        record = {"week": "2026-W48", "status": r["status"], "post": r["post"], "failures": r["failures"],
                  "attempts": r["attempts"], "facts": self.f,
                  "provenance": {"model": "claude-opus-5-5", "effort": "medium", "max_tokens": 8000,
                                 "prompt_version": "x", "calls": r["calls"],
                                 "tokens": {"input": 1, "output": 1}, "total_cost_usd": r["total_cost_usd"],
                                 "spend_cap_usd": 0.75, "data_fetched_at": "t", "generated_at": "t"}}
        md = wp.render_markdown(record)
        self.assertEqual(md.splitlines()[0], wp.DRAFT_LINE)
        self.assertIn("NEEDS EDIT", md)


if __name__ == "__main__":
    unittest.main()
