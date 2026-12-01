#!/usr/bin/env python3
"""Compare scorer configurations against the frozen reference set.

Run before changing CLAUDE_MODEL, CLAUDE_EFFORT or the scoring prompt:

    python3 scripts/eval_scorer.py                          # current scorer
    python3 scripts/eval_scorer.py claude-opus-5-5:medium claude-haiku-5-5:medium

Each argument is model[:effort]. Scores data/eval/gold-2026-12.json (120
headlines, about $0.30 per configuration on Opus) and prints error against
the reference. Lower MAE and fewer wrong about_ai calls are better; the three
reference raters disagree with each other by about 0.02, which is the floor.
"""

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import mean

from fetch_and_build import (
    CLAUDE_EFFORT,
    CLAUDE_MODEL,
    _get_claude_client,
    claude_request,
    parse_claude_message,
)

GOLD = Path(__file__).resolve().parent.parent / "data" / "eval" / "gold-2026-12.json"


def direction(x: float) -> int:
    return 0 if abs(x) < 0.15 else (1 if x > 0 else -1)


def main():
    client = _get_claude_client()
    if client is None:
        raise SystemExit("ANTHROPIC_API_KEY (and the anthropic package) are required.")
    items = json.loads(GOLD.read_text())["items"]
    configs = sys.argv[1:] or [f"{CLAUDE_MODEL}:{CLAUDE_EFFORT}"]

    for config in configs:
        model, _, effort = config.partition(":")
        effort = effort or CLAUDE_EFFORT

        def score(item):
            text = f"{item['title']}. {item['summary']}" if item["summary"] else item["title"]
            request = claude_request(text, model)
            request["output_config"]["effort"] = effort
            msg = client.messages.create(**request)
            return parse_claude_message(msg), msg.usage

        with ThreadPoolExecutor(6) as pool:
            results = list(pool.map(score, items))
        scored = [(i, r[0], r[1]) for i, r in zip(items, results) if r[0] is not None]
        on_topic = [(i, s) for i, s, _ in scored if i["ref_about_ai"]]
        errors = [s["sentiment"] - i["ref_sentiment"] for i, s in on_topic]
        dropped = sum(i["ref_about_ai"] and not s["about_ai"] for i, s, _ in scored)
        kept = sum(not i["ref_about_ai"] and s["about_ai"] for i, s, _ in scored)
        agree = mean(direction(s["sentiment"]) == direction(i["ref_sentiment"])
                     for i, s in on_topic)
        tokens_in = mean(u.input_tokens + (u.cache_read_input_tokens or 0)
                         + (u.cache_creation_input_tokens or 0) for _, _, u in scored)
        tokens_out = mean(u.output_tokens for _, _, u in scored)
        print(f"{model}:{effort}  scored {len(scored)}/{len(items)}  "
              f"MAE {mean(abs(e) for e in errors):.3f}  bias {mean(errors):+.3f}  "
              f"direction {agree:.0%}  real AI stories dropped {dropped}  "
              f"off-topic kept {kept}  tokens/headline {tokens_in:.0f} in, {tokens_out:.0f} out")


if __name__ == "__main__":
    main()
