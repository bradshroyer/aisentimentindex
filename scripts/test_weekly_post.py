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
             "body": ("Wednesday had the week's highest daily reading (+0.20), and among days with at least "
                      f"10 headlines Friday had the lowest ({M}0.10). Bloomberg reported that “Nvidia shares slide 5% as AI spending doubts "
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

    def test_superlative_keeps_its_condition_when_a_thin_row_beats_it(self):
        # Sunday read −0.40 on 4 headlines: Friday is the lowest only among solid days.
        self.assertEqual(set(wp.beaten_comparisons(self.f)), {"lowest_day"})
        p = self.edit(2, "among days with at least 10 headlines Friday had the lowest", "Friday had the lowest")
        self.assertFails(p, "superlatives", "condition")
        # Nothing beats Wednesday's high, so that one may stand bare (as in the good post).

    def test_moved_the_most_is_a_superlative(self):
        f = copy.deepcopy(self.f)
        move = next(c for c in f["comparisons"] if c["id"] == "biggest_outlet_move")
        o = next(o for o in f["outlets"] if o["source"] == move["subjects"][0])
        said = f"{o['source']} moved the most, from {o['prior_mean_display']} to {o['mean_display']}. "
        p = copy.deepcopy(self.post)
        p["sections"][0]["body"] = said + p["sections"][0]["body"]
        self.assertEqual(wp.validate(p, f), [])  # "from A to B" states the move
        other = next(x for x in f["outlets"] if x["source"] != o["source"])
        p2 = copy.deepcopy(self.post)
        p2["sections"][0]["body"] = f"{other['source']} moved the most. " + p2["sections"][0]["body"]
        self.assertTrue([x for x in wp.validate(p2, f) if x.startswith("superlatives:")])
        # A thin outlet with a bigger move puts the condition back in the sentence.
        thin = next(x for x in f["outlets"] if x["source"] != o["source"])
        thin.update(count=4, prior_count=4, magnitude_display="0.90")
        self.assertIn("biggest_outlet_move", wp.beaten_comparisons(f))
        self.assertTrue([x for x in wp.validate(p, f) if "condition" in x])
        p["sections"][0]["body"] = "Among outlets with at least 10 headlines in both weeks, " + p["sections"][0]["body"]
        self.assertFalse([x for x in wp.validate(p, f) if "condition" in x])

    def test_the_condition_must_be_the_comparisons_own(self):
        self.assertTrue(wp.has_condition("most_positive_outlet", "Among outlets with at least 10 headlines, X"))
        self.assertTrue(wp.has_condition("lowest_day", "Among days with 10 headlines or more, Friday"))
        self.assertTrue(wp.has_condition("lowest_day", "among days with ten or more headlines"))
        self.assertFalse(wp.has_condition("lowest_day", "Friday, with 10 headlines, had"))
        # The biggest move is among outlets with enough headlines in BOTH weeks.
        this_week = "Among outlets with at least 10 headlines this week, X moved the most"
        self.assertFalse(wp.has_condition("biggest_outlet_move", this_week))
        self.assertTrue(wp.has_condition("biggest_outlet_move", this_week.replace("this week", "in both weeks")))

    def test_other_ways_to_say_moved_the_most_are_superlatives_too(self):
        for said in ("moved the most", "shifted the most", "moves the most", "had the widest move"):
            p = copy.deepcopy(self.post)
            p["sections"][0]["body"] = f"Wired {said} this week. " + p["sections"][0]["body"]
            self.assertTrue([x for x in wp.validate(p, self.f) if x.startswith("superlatives:")], said)

    def test_the_weeks_low_is_a_superlative(self):
        # "the week's high" is the writer prompt's own example; the low here is beaten by a thin Sunday.
        p = self.edit(2, "among days with at least 10 headlines Friday had the lowest", "Friday read the week's low")
        self.assertFails(p, "superlatives", "condition")
        ok = self.edit(2, "Wednesday had the week's highest daily reading (+0.20)",
                       "Wednesday read +0.20, the week's high")
        self.assertEqual(wp.validate(ok, self.f), [])
        self.assertEqual(wp.validate(self.edit(1, "The Guardian carried", "Moved most of the week, The Guardian carried"),
                                     self.f), [])
        curly = self.edit(2, "among days with at least 10 headlines Friday had the lowest", "Friday read the week’s low")
        self.assertFails(curly, "superlatives", "condition")
        self.assertFalse(wp.SUPERLATIVE_RE.search("Sunday was the week's low-volume day"))

    def test_a_week_superlative_beside_the_extreme_days_reading_is_not_a_day_claim(self):
        f = copy.deepcopy(self.f)
        week = {"id": "lowest_week_in_window", "claim": "x", "terms": ["lowest", "since"],
                "subjects": ["2026-W18", "weeks"], "values": [f["index"]["mean_display"]]}
        f["comparisons"].append(week)
        f["allowed_numbers"].append("13")
        p = copy.deepcopy(self.post)
        p["sections"][2]["body"] = (f"This week's reading ({f['index']['mean_display']}) is the lowest of the "
                                    f"13 weeks since 2026-W18, and Friday read {M}0.10. " + FILLER * 4)
        self.assertFalse([x for x in wp.validate(p, f) if x.startswith("superlatives:")])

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


def reviewed(*issues):
    return response(text=json.dumps({"issues": list(issues)}), inp=10000, out=1000)


def issue(severity="must_fix", where="section 1", passage="TechCrunch reported", kind="attribution",
          problem="Headline 1 says the company said so.", fix="TechCrunch reported the company saying"):
    return {"where": where, "passage": passage, "kind": kind, "severity": severity, "problem": problem,
            "ids": [1], "fix": fix}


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
        c = FakeClient([response(self.good), reviewed()])
        r = wp.generate(self.f, c, log=lambda *_: None)
        req = c.requests[0]
        self.assertEqual(r["status"], "DRAFT")
        self.assertEqual(req["model"], "claude-opus-5-5")
        self.assertEqual(req["max_tokens"], wp.MAX_TOKENS)
        self.assertEqual(req["output_config"]["format"]["type"], "json_schema")
        self.assertNotIn("temperature", req)
        self.assertEqual(req["messages"][-1]["role"], "user")  # no prefill
        first = req["messages"][0]["content"][0]
        self.assertIn("<week_facts>", first["text"])
        self.assertEqual(first["cache_control"], {"type": "ephemeral"})
        self.assertAlmostEqual(r["total_cost_usd"], 0.08 + 0.06)  # the draft and its review

    def test_retry_then_pass(self):
        c = FakeClient([response(self.bad), response(self.good), reviewed()])
        r = wp.generate(self.f, c, log=lambda *_: None)
        self.assertEqual(r["status"], "DRAFT")
        self.assertEqual([x["step"] for x in r["calls"]], ["draft", "retry", "review"])
        self.assertAlmostEqual(r["total_cost_usd"], 0.16 + 0.06)  # the retry is counted
        retry = c.requests[1]["messages"]
        self.assertEqual([m["role"] for m in retry], ["user", "assistant", "user"])
        self.assertIn("direction", retry[-1]["content"])

    def test_two_failures_need_edit(self):
        c = FakeClient([response(self.bad), response(self.bad)])
        r = wp.generate(self.f, c, log=lambda *_: None)
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertTrue(r["failures"])
        self.assertEqual(len(r["attempts"]), 2)
        self.assertIsNone(r["review"])  # a draft the validator rejects twice isn't worth a review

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


class Review(unittest.TestCase):
    """The review step: a second call reads the draft against the facts, and
    what it finds goes back to the writer."""

    def setUp(self):
        self.f = fixture_facts()
        self.good = good_post(self.f)
        self.fixed = copy.deepcopy(self.good)
        self.fixed["sections"][0]["body"] = self.fixed["sections"][0]["body"].replace(
            "TechCrunch reported that", "TechCrunch carried the headline")
        self.fixed2 = copy.deepcopy(self.fixed)
        self.fixed2["picks"][0]["why"] = "A large funding round."
        self.quiet = lambda *_: None

    def gen(self, *responses, **kw):
        c = FakeClient(responses)
        return wp.generate(self.f, c, log=self.quiet, **kw), c

    def test_review_request_is_its_own_conversation(self):
        r, c = self.gen(response(self.good), reviewed())
        req = c.requests[1]
        self.assertEqual(req["system"], wp.REVIEW_PROMPT)
        self.assertEqual(len(req["messages"]), 1)  # never the writer's turns
        blocks = req["messages"][0]["content"]
        self.assertEqual(blocks[0], c.requests[0]["messages"][0]["content"][0])  # same facts bytes
        self.assertIn("<draft>", blocks[1]["text"])
        self.assertEqual(req["output_config"]["format"]["schema"], wp.REVIEW_SCHEMA)
        self.assertTrue(r["review"]["complete"])
        self.assertEqual(r["review"]["version"], wp.review_version())

    def test_must_fix_goes_back_to_the_writer_and_is_reviewed_again(self):
        r, c = self.gen(response(self.good), reviewed(issue()), response(self.fixed), reviewed())
        self.assertEqual(r["status"], "DRAFT")
        self.assertEqual([x["step"] for x in r["calls"]], ["draft", "review", "revise", "review"])
        self.assertEqual(r["post"], self.fixed)
        revise = c.requests[2]["messages"]
        self.assertEqual([m["role"] for m in revise], ["user", "assistant", "user"])
        self.assertEqual(json.loads(revise[1]["content"]), self.good)
        self.assertIn("Headline 1 says the company said so.", revise[2]["content"])
        self.assertIn("leave every other sentence as it is", revise[2]["content"])
        self.assertEqual(r["review"]["revisions"], 1)
        self.assertEqual(len(r["review"]["rounds"]), 2)
        self.assertEqual(r["review"]["open"], [])

    def test_gives_up_after_two_rewrites(self):
        r, c = self.gen(response(self.good), reviewed(issue()), response(self.fixed), reviewed(issue()),
                        response(self.fixed2), reviewed(issue()))
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertEqual(r["review"]["revisions"], wp.MAX_REVISIONS)
        self.assertEqual(r["review"]["sent_back"], 2)
        self.assertEqual(len(r["review"]["open"]), 1)
        self.assertTrue(r["failures"][0].startswith("review: section 1"))
        self.assertTrue(r["review"]["complete"])  # reviewed, and the review did not pass it
        self.assertEqual(c.responses, [])

    def test_rewrite_that_changes_nothing_does_not_clear_a_finding(self):
        # A second reviewer might simply miss it; silence on identical text is not a fix.
        r, c = self.gen(response(self.good), reviewed(issue()), response(copy.deepcopy(self.good)), reviewed())
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertEqual(len(c.requests), 3)  # no second review of the same words
        self.assertEqual(len(r["review"]["open"]), 1)
        self.assertIn("changed nothing", r["failures"][-1])

    def test_second_review_is_told_what_the_rewrite_was_meant_to_fix(self):
        r, c = self.gen(response(self.good), reviewed(issue()), response(self.fixed), reviewed())
        first, second = (c.requests[i]["messages"][0]["content"][1]["text"] for i in (1, 3))
        self.assertNotIn("<earlier_findings>", first)
        self.assertIn("<earlier_findings>", second)
        self.assertIn("Headline 1 says the company said so.", second)
        self.assertNotIn("TechCrunch reported the company saying", second)  # the finding, not the suggested fix

    def test_failed_optional_rewrite_keeps_the_text_that_already_passed(self):
        minor = issue(severity="minor", kind="unsupported")
        broken = copy.deepcopy(self.fixed)
        broken["direction"] = "down"
        broken2 = copy.deepcopy(broken)
        broken2["picks"][0]["why"] = "Another."
        for tail in ([response(stop="max_tokens", text='{"title": "x')], [response(broken), response(broken2)],
                     [response(self.fixed), reviewed(issue()), response(self.fixed2), reviewed(issue())]):
            r, c = self.gen(response(self.good), reviewed(minor), *tail)
            self.assertEqual(r["status"], "DRAFT", tail)
            self.assertEqual(r["post"], self.good)
            self.assertEqual(r["review"]["notes"], [minor])
            self.assertTrue(r["review"]["complete"])
            self.assertEqual(r["review"]["text_sha"], wp.text_sha(self.good))
            self.assertIn("stopped", r["review"])

    def test_api_error_in_the_review_keeps_the_paid_draft(self):
        class Boom(FakeClient):
            def create(self, **kwargs):
                if not self.responses:
                    raise RuntimeError("overloaded")
                return super().create(**kwargs)
        r = wp.generate(self.f, Boom([response(self.good)]), log=self.quiet)
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertEqual(r["post"], self.good)
        self.assertIn("RuntimeError: overloaded", r["failures"][0])
        self.assertEqual(len(r["calls"]), 1)
        with self.assertRaises(wp.CallFailed):  # nothing to keep when the draft call itself fails
            wp.generate(self.f, Boom([]), log=self.quiet)

    def test_list_like_paragraph_earns_one_rewrite_then_becomes_a_note(self):
        dense = issue(severity="minor", kind="density")
        again = issue(severity="minor", kind="density", passage="TechCrunch carried the headline")
        r, c = self.gen(response(self.good), reviewed(dense), response(self.fixed), reviewed(again))
        self.assertEqual(r["status"], "DRAFT")
        self.assertEqual(r["review"]["revisions"], 1)
        self.assertEqual(r["review"]["notes"], [again])
        self.assertEqual(c.responses, [])

    def test_other_minor_findings_go_back_while_a_rewrite_is_left(self):
        minor = issue(severity="minor", kind="unsupported")
        again = issue(severity="minor", kind="hedge", passage="TechCrunch carried the headline")
        r, c = self.gen(response(self.good), reviewed(minor), response(self.fixed), reviewed(again),
                        response(self.fixed2), reviewed(again))
        self.assertEqual(r["status"], "DRAFT")  # a minor finding never blocks a draft
        self.assertEqual(r["review"]["revisions"], wp.MAX_REVISIONS)
        self.assertEqual(r["review"]["notes"], [again])
        self.assertEqual(c.responses, [])

    def test_sensitive_passage_is_a_note_not_a_rewrite(self):
        human = issue(severity="human", kind="sensitive", problem="A lawsuit over a death; worded as alleged.",
                      fix="Keep or cut: your call.")
        r, c = self.gen(response(self.good), reviewed(human))
        self.assertEqual(r["status"], "DRAFT")
        self.assertEqual(len(c.requests), 2)
        self.assertEqual(r["review"]["notes"], [human])
        md = wp.render_markdown(wp.make_record("2026-W48", r, self.f, 2.0, AS_OF, dt.datetime(2026, 12, 2)))
        self.assertIn("## For the editor", md)
        self.assertIn("sensitive, your call", md)
        self.assertIn("1 note(s) for the editor", md)

    def test_rewrite_the_validator_rejects_goes_straight_back(self):
        broken = copy.deepcopy(self.fixed)
        broken["direction"] = "down"
        r, c = self.gen(response(self.good), reviewed(issue()), response(broken), response(self.fixed),
                        reviewed())
        self.assertEqual([x["step"] for x in r["calls"]], ["draft", "review", "revise", "revise", "review"])
        self.assertIn("direction", c.requests[3]["messages"][2]["content"])
        self.assertNotIn("The editor's findings", c.requests[3]["messages"][2]["content"])
        self.assertEqual(r["status"], "DRAFT")

    def test_unreviewed_final_text_is_not_a_draft(self):
        broken = copy.deepcopy(self.fixed)
        broken["direction"] = "down"
        broken2 = copy.deepcopy(broken)
        broken2["picks"][0]["why"] = "Another."
        r, _ = self.gen(response(self.good), reviewed(issue()), response(broken), response(broken2))
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertFalse(r["review"]["complete"])
        self.assertTrue(any(x.startswith("direction:") for x in r["failures"]))
        self.assertTrue(any("not reviewed again" in x for x in r["failures"]))

    def test_review_that_does_not_finish_blocks_the_draft(self):
        r, _ = self.gen(response(self.good), response(stop="refusal", text=""))
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertEqual(r["post"], self.good)  # the draft is kept for a person
        self.assertIn("did not complete", r["failures"][0])
        self.assertFalse(r["review"]["complete"])

    def test_spend_cap_in_the_review_keeps_the_draft(self):
        r, c = self.gen(response(self.good, out=7000), reviewed(), spend_cap=0.35)
        self.assertEqual(len(c.requests), 1)
        self.assertEqual(r["status"], "NEEDS EDIT")
        self.assertEqual(r["post"], self.good)
        self.assertIn("cap", r["failures"][0])

    def test_passage_not_in_the_draft_is_marked(self):
        r, _ = self.gen(response(self.good), reviewed(issue(severity="human", passage="words not in the note")))
        self.assertIs(r["review"]["notes"][0]["passage_found"], False)

    def test_saved_draft_that_predates_a_check_gets_both_lists_in_one_rewrite(self):
        old = copy.deepcopy(self.good)
        old["sections"][2]["body"] = old["sections"][2]["body"].replace(
            "among days with at least 10 headlines Friday had the lowest", "Friday had the lowest")
        c = FakeClient([reviewed(issue()), response(self.fixed), reviewed()])
        run, attempts = wp.Run(c, log=self.quiet), [{"attempt": 1, "failures": []}]
        post, failures, rev = wp.review_and_revise(old, self.f, run, attempts)
        self.assertEqual((post, failures), (self.fixed, []))
        ask = c.requests[1]["messages"][2]["content"]
        self.assertIn("The automatic checker rejected these", ask)
        self.assertIn("The editor's findings", ask)
        self.assertEqual(attempts[-1], {"attempt": 2, "step": "revise", "failures": []})

    def test_review_of_a_saved_draft_rechecks_what_the_last_review_left(self):
        left = issue(severity="minor", kind="hedge")
        c = FakeClient([reviewed()])
        wp.review_and_revise(self.good, self.f, wp.Run(c, log=self.quiet), [], earlier=[left])
        self.assertIn(left["problem"], c.requests[0]["messages"][0]["content"][1]["text"])

    def test_apply_review_adds_to_the_saved_record(self):
        record = fake_record("2026-W48", self.f, self.good, dt.datetime(2026, 12, 1, 17, 0))
        was = record["provenance"]["generated_at"]
        c = FakeClient([reviewed(issue()), response(self.fixed), reviewed()])
        run, attempts = wp.Run(c, log=self.quiet), list(record["attempts"])
        post, failures, rev = wp.review_and_revise(record["post"], record["facts"], run, attempts)
        record = wp.apply_review(record, post, failures, attempts, rev, run, dt.datetime(2026, 12, 2, 20, 0))
        prov = record["provenance"]
        self.assertEqual(record["status"], "DRAFT")
        self.assertEqual(record["post"], self.fixed)
        self.assertEqual([x["attempt"] for x in prov["calls"]], [1, 2, 3, 4])
        self.assertAlmostEqual(prov["total_cost_usd"], 0.1 + run.spent)
        self.assertEqual(prov["generated_at"], was)
        self.assertIn("revised_at", prov)
        self.assertIn("1 rewrite(s)", wp.render_markdown(record))

    def test_apply_review_takes_down_a_published_note_whose_text_changed(self):
        record = fake_record("2026-W48", self.f, self.good, dt.datetime(2026, 12, 1, 17, 0))
        record.update(published=True, published_on="2026-12-02")
        record["label"] = wp.status_line(record)
        c = FakeClient([reviewed(issue()), response(self.fixed), reviewed()])
        run, attempts = wp.Run(c, log=self.quiet), list(record["attempts"])
        post, failures, rev = wp.review_and_revise(record["post"], record["facts"], run, attempts)
        record = wp.apply_review(record, post, failures, attempts, rev, run, dt.datetime(2026, 12, 3, 9, 0))
        self.assertEqual(record["post"], self.fixed)
        self.assertFalse(record["published"])
        self.assertNotIn("published_on", record)
        self.assertEqual(record["label"], wp.DRAFT_LINE)
        self.assertTrue(wp.render_markdown(record).startswith(wp.DRAFT_LINE))

    def test_apply_review_keeps_a_published_note_whose_text_is_unchanged(self):
        record = fake_record("2026-W48", self.f, self.good, dt.datetime(2026, 12, 1, 17, 0))
        record.update(published=True, published_on="2026-12-02")
        c = FakeClient([reviewed()])
        run, attempts = wp.Run(c, log=self.quiet), list(record["attempts"])
        post, failures, rev = wp.review_and_revise(record["post"], record["facts"], run, attempts)
        record = wp.apply_review(record, post, failures, attempts, rev, run, dt.datetime(2026, 12, 3, 9, 0))
        self.assertTrue(record["published"])
        self.assertEqual(record["published_on"], "2026-12-02")


AS_OF = "2026-12-02T17:00:00+00:00"


class FakeQuery:
    """As much of the Supabase query builder as weekly_post.py uses."""

    def __init__(self, rows):
        self.rows = rows

    def select(self, _cols):
        return self

    def _keep(self, test):
        return FakeQuery([r for r in self.rows if test(r)])

    def gte(self, k, v):
        return self._keep(lambda r: r[k] >= v)

    def lte(self, k, v):
        return self._keep(lambda r: r[k] <= v)

    def gt(self, k, v):
        return self._keep(lambda r: r[k] > v)

    def in_(self, k, vs):
        return self._keep(lambda r: r[k] in vs)

    def order(self, k):
        return FakeQuery(sorted(self.rows, key=lambda r: r[k]))

    def range(self, a, b):
        return FakeQuery(self.rows[a:b + 1])

    def execute(self):
        return SimpleNamespace(data=copy.deepcopy(self.rows))


class FakeDb:
    """headlines rows, with daily_scores rebuilt from them as reaggregate.py does."""

    def __init__(self):
        self.rows, n = [], 1000
        d = dt.date(2026, 11, 16)
        while d <= dt.date(2026, 12, 1):
            for source, score in (("TechCrunch", 0.3), ("The Guardian", -0.2), ("Bloomberg", 0.1), ("Wired", 0.0)):
                for k in range(3):
                    self.add(n, d.isoformat(), source, score, f"{source} {d} {k}")
                    n += 1
            d += dt.timedelta(days=1)
        for h in fixture_headlines():
            self.rows.append({**h, "timestamp": f"{h['date']}T12:00:00.5+00:00"})
        self.reaggregate()

    def add(self, id_, date, source, score, title, timestamp=None, **extra):
        self.rows.append({**hl(id_, date, source, score, title),
                          "timestamp": timestamp or f"{date}T12:00:00.123456+00:00", **extra})

    def row(self, id_):
        return next(r for r in self.rows if r["id"] == id_)

    def delete(self, id_):
        self.rows = [r for r in self.rows if r["id"] != id_]

    def reaggregate(self):
        from fetch_and_build import aggregate_daily
        self.daily = [{"date": d, **v} for d, v in aggregate_daily(self.rows).items()]

    def table(self, name):
        assert name == "headlines"
        return FakeQuery(self.rows)


class LateHeadlines(unittest.TestCase):
    """A note is checked against the data as of its own fetch: a headline
    ingested later is not drift, and every other change still is."""

    LATE = "2026-12-06T10:24:20.361066+00:00"

    def setUp(self):
        self.db = FakeDb()
        facts = wp.build_facts("2026-W48", self.db.daily,
                               wp.fetch_week_headlines(self.db, *wp.week_bounds("2026-W48"), SOURCES),
                               SOURCES, [], TODAY)
        post = {"sections": [{"cites": [1, 2]}], "picks": [{"id": 5, "why": ""}]}
        self.record = {"week": "2026-W48", "facts": facts, "post": post, "provenance": {"data_fetched_at": AS_OF}}

    def check(self):
        facts, headlines, late = wp.facts_for_check(self.db, self.record, self.db.daily, SOURCES, [], TODAY)
        return wp.drift(self.record, facts, headlines), late

    def add_late(self):
        self.db.add(9001, "2026-11-25", "The Guardian", -0.9, "A late story", self.LATE)      # in the week
        self.db.add(9002, "2026-11-18", "TechCrunch", -0.9, "A late prior-week story", self.LATE)
        self.db.reaggregate()

    def test_nothing_changed(self):
        self.assertEqual(self.check(), ([], 0))

    def test_late_rows_are_not_drift(self):
        self.add_late()
        live = wp.build_facts("2026-W48", self.db.daily, self.db.rows, SOURCES, [], TODAY)
        self.assertTrue(wp.drift(self.record, live, self.db.rows))  # they do move the live figures
        self.assertEqual(self.check(), ([], 2))

    def test_late_row_on_a_day_that_had_none(self):
        self.db.rows = [r for r in self.db.rows if r["date"] != "2026-11-29"]
        self.db.reaggregate()
        self.record["facts"] = wp.build_facts("2026-W48", self.db.daily, self.db.rows, SOURCES, [], TODAY)
        self.record["post"]["picks"] = []
        self.db.add(9003, "2026-11-29", "Wired", -0.9, "The only Sunday story", self.LATE)
        self.db.reaggregate()
        self.assertEqual(self.check(), ([], 1))

    def test_off_topic_late_row_changes_nothing(self):
        self.db.add(9004, "2026-11-25", "Wired", -0.9, "A phone review", self.LATE, about_ai=False)
        self.db.reaggregate()
        self.assertEqual(self.check(), ([], 0))

    def test_deleted_cited_headline_fails_beside_late_rows(self):
        self.add_late()
        self.db.delete(1)
        self.assertTrue(any("headline 1 " in x and "no longer on the site" in x for x in self.check()[0]))

    def test_deleted_cited_headline_reingested_late_fails(self):
        was = self.db.row(1)
        self.db.delete(1)
        self.db.add(9005, was["date"], was["source"], was["score"], was["title"], self.LATE)
        self.db.reaggregate()
        self.assertTrue(any("headline 1 " in x and "no longer on the site" in x for x in self.check()[0]))

    def test_rescored_cited_headline_fails_beside_late_rows(self):
        self.add_late()
        self.db.row(2)["score"] = -0.3
        self.assertIn(f"headline 2 score: {M}0.70 -> {M}0.30", self.check()[0])

    def test_dedupe_on_the_day_of_a_late_row_fails(self):
        self.add_late()
        self.db.delete(next(r["id"] for r in self.db.rows if r["date"] == "2026-11-25" and r["id"] >= 1000))
        self.db.reaggregate()
        out, _ = self.check()
        self.assertTrue(any(x.startswith("Wed Nov 25 count: ") for x in out), out)

    def test_older_row_brought_back_on_topic_fails(self):
        self.db.add(8000, "2026-11-25", "Wired", -0.9, "Judged on-topic by a rescore")  # ingested that day
        self.db.reaggregate()
        self.assertTrue(any(x.startswith("Wed Nov 25 count: ") for x in self.check()[0]))

    def test_wrong_daily_scores_row_is_not_hidden_by_a_late_row(self):
        self.add_late()
        next(d for d in self.db.daily if d["date"] == "2026-11-25")["mean"] = 0.9
        self.assertTrue(any(x.startswith("Wed Nov 25 mean_display: ") for x in self.check()[0]))

    def test_is_late_compares_seconds(self):
        for ts, late in (("2026-12-02T17:00:00.9+00:00", False), ("2026-12-02T17:00:01+00:00", True),
                         ("2026-12-02T16:59:59.999999+00:00", False), ("2026-04-22T15:01:50+00:00", False)):
            self.assertIs(wp.is_late({"timestamp": ts}, AS_OF), late, ts)


class SavedNotes(unittest.TestCase):
    def test_every_committed_note_says_when_its_facts_were_fetched(self):
        for path in sorted(wp.OUT_DIR.glob("*-W*.json")):
            r = json.loads(path.read_text())
            as_of = wp.record_as_of(r)
            self.assertIsNotNone(as_of, path.name)
            self.assertGreater(as_of[:10], r["facts"]["last_complete_day"], path.name)
            self.assertLessEqual(as_of, r["provenance"]["generated_at"], path.name)


class Check(unittest.TestCase):
    """--check: what stops a saved draft from being merged."""

    def setUp(self):
        self.f = fixture_facts()
        self.hs = [h for h in fixture_headlines()]
        r = wp.generate(self.f, FakeClient([response(good_post(self.f)), reviewed()]), log=lambda *_: None)
        self.record = wp.make_record("2026-W48", r, self.f, 2.0, AS_OF, dt.datetime(2026, 12, 2))

    def test_reviewed_draft_passes(self):
        self.assertEqual(wp.check_problems(self.record, self.f, self.hs), [])

    def test_unreviewed_draft_does_not(self):
        self.record["review"] = None
        self.assertIn("not reviewed", wp.check_problems(self.record, self.f, self.hs)[0])

    def test_record_without_a_fetch_time_does_not(self):
        for at in (None, "t", "2026-12-02"):
            self.record["provenance"]["data_fetched_at"] = at
            self.assertIn("when its facts were fetched", wp.check_problems(self.record, self.f, self.hs)[0])

    def test_open_finding_does_not(self):
        self.record["review"]["open"] = [issue()]
        self.assertIn("did not pass", wp.check_problems(self.record, self.f, self.hs)[0])

    def test_older_review_version_does_not(self):
        self.record["review"]["version"] = "weekly-review-0+abc"
        self.assertIn("current is", wp.check_problems(self.record, self.f, self.hs)[0])

    def test_hand_edit_that_breaks_a_rule_does_not(self):
        self.record["post"]["direction"] = "down"
        self.assertTrue(wp.check_problems(self.record, self.f, self.hs)[0].startswith("validator: direction"))

    def test_edit_after_the_review_does_not(self):
        # Wording no validator rule covers: only the review could judge it, and it never saw it.
        body = self.record["post"]["sections"][1]["body"]
        self.record["post"]["sections"][1]["body"] = body.replace("a suit from artists", "a damning suit from artists")
        self.assertEqual(wp.validate(self.record["post"], self.f), [])
        self.assertIn("edited after its review", wp.check_problems(self.record, self.f, self.hs)[0])

    def test_markdown_says_why_there_is_no_review(self):
        bad = good_post(self.f)
        bad["direction"] = "down"
        r = wp.generate(self.f, FakeClient([response(bad), response(bad)]), log=lambda *_: None)
        md = wp.render_markdown(wp.make_record("2026-W48", r, self.f, 2.0, AS_OF, dt.datetime(2026, 12, 2)))
        self.assertIn("Review: not run (the validator rejected the draft", md)

    def test_older_prompt_is_fine_once_validated_and_reviewed(self):
        self.record["provenance"]["prompt_version"] = "weekly-pilot-3+0000"
        self.assertEqual(wp.check_problems(self.record, self.f, self.hs), [])


class Publish(unittest.TestCase):
    """scripts/publish_weekly.py: the only thing that sets "published"."""

    def setUp(self):
        import publish_weekly
        self.pw = publish_weekly
        f = fixture_facts()
        self.record = fake_record("2026-W48", f, good_post(f), dt.datetime(2026, 12, 2, tzinfo=dt.timezone.utc))
        self.day = dt.date(2026, 12, 8)

    def test_a_new_record_is_not_published(self):
        self.assertIs(self.record["published"], False)
        self.assertEqual(wp.status_line(self.record), wp.DRAFT_LINE)

    def test_publishing_changes_only_the_publication_fields(self):
        out = self.pw.set_published(self.record, True, self.day)
        self.assertIs(out["published"], True)
        self.assertEqual(out["published_on"], "2026-12-08")
        self.assertEqual(list(out)[:5], ["week", "status", "label", "published", "published_on"])
        self.assertEqual(out["label"], "Published on 2026-12-08 at https://sentimentindex.ai/weekly/2026-W48. "
                                       "Drafted by Claude from the week's data and checked by an automatic review.")
        for k in self.record:
            if k not in ("published", "label"):
                self.assertEqual(out[k], self.record[k], k)
        self.assertEqual(wp.text_sha(out["post"]), wp.text_sha(self.record["post"]))
        self.assertIs(self.record["published"], False)  # the input is left alone
        md = wp.render_markdown(out)
        self.assertEqual(md.splitlines()[0], out["label"])
        self.assertNotIn("DRAFT — not published", md)

    def test_publishing_again_keeps_the_first_date(self):
        once = self.pw.set_published(self.record, True, self.day)
        twice = self.pw.set_published(once, True, dt.date(2027, 1, 1))
        self.assertEqual(twice["published_on"], "2026-12-08")

    def test_taking_down_restores_the_draft_record(self):
        up = self.pw.set_published(self.record, True, self.day)
        down = self.pw.set_published(up, False, self.day)
        self.assertEqual(down, self.record)
        self.assertEqual(list(down), list(self.record))

    def test_decide(self):
        d = self.pw.decide
        live = {"published": True}
        self.assertEqual(d({}, [], publish=True), "publish")
        self.assertEqual(d({}, [], publish=False), "ready")
        self.assertEqual(d({}, ["week count: 1 -> 2"], publish=True), "not ready")
        self.assertEqual(d(live, [], publish=True), "keep")
        self.assertEqual(d(live, ["week count: 1 -> 2"], publish=False), "take down")


if __name__ == "__main__":
    unittest.main()
