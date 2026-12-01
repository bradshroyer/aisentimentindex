export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://sentimentindex.ai";

export const SITE_HOST = new URL(SITE_URL).host;

// The model that scores headlines. Mirrors CLAUDE_MODEL in
// scripts/fetch_and_build.py — change both together.
export const SCORER_NAME = "Claude Opus";
export const SCORER_MODEL_ID = "claude-opus-5-5";
