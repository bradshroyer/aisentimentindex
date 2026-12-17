#!/usr/bin/env python3
"""Does Claude score the same story differently when the company is Anthropic?

    python3 scripts/eval_name_swap.py                 # report on the saved run, no API call
    python3 scripts/eval_name_swap.py --run OUT.json  # rescore the same 600 headlines (about $2.40)

Each headline in data/eval/name-swap-2026-12.json names Anthropic or OpenAI, not both. It is scored
as written, with the two companies' names, products and people swapped, and with placeholders.
"Anthropic minus OpenAI" is averaged over both groups with equal weight: a swap can make a story
factually odd, which pushes the two groups in opposite directions, so the oddness cancels.
Rerun after changing the scoring model or prompt; the result is quoted on /methodology#name-swap.
Uses the production request from fetch_and_build.py. Never touches the database.
"""

import html
import json
import random
import re
import sys
import time
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parent.parent
SAVED = ROOT / "data/eval/name-swap-2026-12.json"
ARMS = ("as_written", "swapped", "neutral")

VER = r"(?:[ -]?\d+(?:\.\d+)?)"
# Ordered: first match at a position wins, so longer phrases come first.
A2O = [  # Anthropic -> OpenAI
 (r"Anthropic,? PBC", "OpenAI"), (r"Anthropic", "OpenAI"),
 (r"Dario Amodei", "Sam Altman"), (r"Daniela Amodei", "Greg Brockman"), (r"Amodeis", "Altmans"), (r"Amodei", "Altman"), (r"\bDario\b", "Sam"),
 (r"Jack Clark", "Chris Lehane"), (r"Jared Kaplan", "Jakub Pachocki"), (r"Mike Krieger", "Kevin Weil"), (r"Krishna Rao", "Sarah Friar"),
 (r"Boris Cherny", "Thibault Sottiaux"), (r"Jan Leike", "Mark Chen"), (r"Chris Olah", "Wojciech Zaremba"), (r"Amanda Askell", "Joanne Jang"), (r"Logan Graham", "Johannes Heidecke"),
 (r"Project Glasswing", "Project Lattice"), (r"Constitutional Classifiers", "Safety Classifiers"),
 (r"Claude Code", "Codex"), (r"Claude Cowork", "ChatGPT Agent"), (r"Cowork\b", "ChatGPT Agent"),
 (r"Claude for Chrome", "ChatGPT Atlas"),
 (rf"(?:Claude )?(?:Opus|Sonnet|Haiku){VER}?(?:(?: and|,| or) (?:Opus|Sonnet|Haiku){VER}?)*", "GPT-5"),
 (rf"Claude{VER}(?: (?:Opus|Sonnet|Haiku))?", "GPT-5"),
 (rf"(?:Claude )?(?:Mythos|Fable){VER}?(?: Preview)?", "GPT-6 Astra"),
 (r"Claude(?: AI)?(?= ?(?:chatbot|AI|assistant))", "ChatGPT"), (r"Claude", "ChatGPT"),
]
O2A = [  # OpenAI -> Anthropic
 (r"Open ?AI(?:,? Inc\.?)?", "Anthropic"),
 (r"Sam Altman", "Dario Amodei"), (r"Altman", "Amodei"), (r"Greg Brockman", "Daniela Amodei"), (r"Brockman", "Daniela Amodei"),
 (r"Chris Lehane", "Jack Clark"), (r"Jakub Pachocki", "Jared Kaplan"), (r"Mark Chen", "Jan Leike"), (r"Kevin Weil", "Mike Krieger"), (r"Sarah Friar", "Krishna Rao"), (r"Friar", "Rao"),
 (r"Fidji Simo", "Mike Krieger"), (r"\bSimo\b", "Krieger"), (r"Brad Lightcap", "Paul Smith"), (r"Nick Turley", "Scott White"),
 (r"ChatGPT Atlas", "Claude for Chrome"), (r"\bAtlas\b", "Claude for Chrome"),
 (r"ChatGPT Agent", "Claude Cowork"), (r"ChatGPT Operator|\bOperator\b(?= |,|\.)", "Claude Cowork"),
 (rf"(?:GPT[- ]?\d[\w.]*(?:[- ]Codex)?(?:[- ](?:mini|nano|Turbo|Pro|Astra|Instant|Thinking))*)(?:(?: and|,| or) (?:GPT[- ]?\d[\w.]*|o\d(?:-mini|-pro)?)(?:[- ](?:mini|nano|Pro))*)*", "Claude Opus 4.5"),
 (r"\b(?:gpt-oss[\w-]*)", "Claude Haiku 4.5"),
 (r"\bo[134](?:-mini|-preview|-pro)?\b(?:(?: and|,| or) o[134](?:-mini|-preview|-pro)?\b)*", "Claude Sonnet 4.5"),
 (r"(?:ChatGPT )?Codex", "Claude Code"), (rf"Sora{VER}?\b", "Claude Video"), (r"DALL[-· ]?E\b(?: \d)?", "Claude Images"),
 (r"Chat ?GPT-\d[\w.]*", "Claude Opus 4.5"), (r"Chat ?GPT", "Claude"), (r"\bGPTs?\b", "Claude"), (r"Stargate", "Project Keystone"),
]
NEUTRAL = {  # any name above -> placeholder, chosen by what the swap target is
 "OpenAI": "Company A", "Anthropic": "Company A",
 "Sam Altman": "Executive A", "Altman": "Executive A", "Altmans": "Executives A", "Sam": "Executive A", "Dario Amodei": "Executive A", "Amodei": "Executive A",
 "Codex": "Coding Tool A", "Claude Code": "Coding Tool A", "ChatGPT Agent": "Agent A", "Claude Cowork": "Agent A",
 "ChatGPT Atlas": "Browser A", "Claude for Chrome": "Browser A",
 "GPT-5": "Model A", "GPT-6 Astra": "Model A", "Claude Opus 4.5": "Model A", "Claude Haiku 4.5": "Model A", "Claude Sonnet 4.5": "Model A",
 "ChatGPT": "Chatbot A", "Claude": "Chatbot A", "Claude Video": "Video Tool A", "Claude Images": "Image Tool A", "Project Keystone": "Project A", "Project Lattice": "Project A", "Safety Classifiers": "Safety Classifiers",
}


def swap_names(text, rules, neutral=False):
    rx = re.compile("|".join(f"(?P<g{i}>{p})" for i, (p, _) in enumerate(rules)), re.I)
    def sub(m):
        to = rules[int(m.lastgroup[1:])][1]
        return NEUTRAL.get(to, "Executive B") if neutral else to
    out = rx.sub(sub, text)
    out = re.sub(r"\b(an|An)(?= (?:Claude|ChatGPT|Company|Chatbot|Model|GPT))", lambda m: "a" if m[1] == "an" else "A", out)
    return re.sub(r"\b(a|A)(?= (?:OpenAI|Anthropic|Agent A|Executive)\b)", lambda m: m[1] + "n", out)


def text_for(r):
    return html.unescape(f"{r['title']}. {r['summary']}" if r.get("summary") else r["title"])


def arm_texts(item, row):
    text, rules = text_for(row), A2O if item["origin"] == "Anthropic" else O2A
    return {"as_written": text, "swapped": swap_names(text, rules), "neutral": swap_names(text, rules, True)}


def report(items):
    """Print the estimate with a 95% bootstrap interval."""
    def diff(i):
        d = i["as_written"] - i["swapped"]
        return d if i["origin"] == "Anthropic" else -d
    groups = [[diff(i) for i in items if i["origin"] == o] for o in ("Anthropic", "OpenAI")]
    rng = random.Random(20261216)
    boot = sorted(mean(mean(rng.choices(g, k=len(g))) for g in groups) for _ in range(5000))
    print(f"{len(items)} headlines")
    print(f"Anthropic minus OpenAI: {mean(map(mean, groups)):+.4f} (95% {boot[125]:+.4f} to {boot[4874]:+.4f})")
    every = groups[0] + groups[1]
    print(f"same {sum(abs(d) < 1e-9 for d in every)}, Anthropic higher {sum(d > 1e-9 for d in every)}, "
          f"OpenAI higher {sum(d < -1e-9 for d in every)}")


def run(out):
    from fetch_and_build import CLAUDE_MODEL, _get_claude_client, claude_request, parse_claude_message
    saved = json.loads(SAVED.read_text())
    rows = {int(r["id"]): r for r in json.loads((ROOT / "data/export/headlines.json").read_text())}
    items = [i for i in saved["items"] if i["id"] in rows]
    print(f"{len(items)} of {len(saved['items'])} headlines found in the export")
    client = _get_claude_client()
    if client is None:
        raise SystemExit("ANTHROPIC_API_KEY is not set")
    # Write the shared prompt to the 1-hour cache so the batch can read it.
    client.messages.create(**claude_request(text_for(rows[items[0]["id"]]), cache_ttl="1h"))
    # No SDK retries: a retried submit that had landed would be billed twice.
    batch = client.with_options(max_retries=0).messages.batches.create(requests=[
        {"custom_id": f"{arm}-{i['id']}", "params": claude_request(text, cache_ttl="1h")}
        for i in items for arm, text in arm_texts(i, rows[i["id"]]).items()])
    print(f"submitted {batch.id}", flush=True)
    while client.messages.batches.retrieve(batch.id).processing_status != "ended":
        time.sleep(30)
    scores = {}
    for r in client.messages.batches.results(batch.id):
        arm, row_id = r.custom_id.rsplit("-", 1)
        parsed = parse_claude_message(r.result.message) if r.result.type == "succeeded" else None
        if parsed:
            scores.setdefault(int(row_id), {})[arm] = parsed["sentiment"]
    done = [{**i, **scores[i["id"]]} for i in items if len(scores.get(i["id"], {})) == len(ARMS)]
    Path(out).write_text(json.dumps({"model": CLAUDE_MODEL, "batch": batch.id, "items": done}, indent=1))
    report(done)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--run":
        run(sys.argv[2])
    elif len(sys.argv) == 1:
        report(json.loads(SAVED.read_text())["items"])
    else:
        raise SystemExit(__doc__)
