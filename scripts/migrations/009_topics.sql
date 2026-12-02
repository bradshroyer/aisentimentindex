-- Migration 009: model-assigned topic and company tags per headline.
--
-- NOT YET APPLIED (written 2026-12-02 with the topic-tags pilot). Do not run
-- until the topic list in data/topics.json is approved; nothing reads or
-- writes these columns before then.
--
-- scripts/tag_topics.py fills them in a tag-only pass: it never updates
-- score, score_raw, about_ai, rationale or scored_by, and daily_scores is
-- not involved.
--   topics           1-2 slugs from data/topics.json, main topic first
--                    ('{other}' when nothing fits). NULL = not tagged yet;
--                    off-topic rows (about_ai = false) are never tagged.
--   companies        canonical names from the fixed list in data/topics.json
--                    ('{}' = tagged, none named). Safe to build pages on.
--   companies_other  other companies the story is about, as the model wrote
--                    them (lightly cleaned). NOT canonical: spelling can
--                    differ between rows. For finding names to promote to
--                    the fixed list, not for pages.
--   tagged_by        model id that produced the tags; NULL = not tagged.
-- All four are NULL by default, so existing rows and the ingest upsert are
-- unaffected.
--
-- RLS needs no change: the existing "Allow public read access on headlines"
-- policy is row-level (FOR SELECT USING (true)), so the new columns are
-- readable by the anon key like every other column, and writes still need
-- the service role key.
-- Run in the Supabase SQL Editor BEFORE `tag_topics.py --apply`, which stops
-- with a pointer to this file if the columns are missing.

ALTER TABLE headlines ADD COLUMN IF NOT EXISTS topics TEXT[];
ALTER TABLE headlines ADD COLUMN IF NOT EXISTS companies TEXT[];
ALTER TABLE headlines ADD COLUMN IF NOT EXISTS companies_other TEXT[];
ALTER TABLE headlines ADD COLUMN IF NOT EXISTS tagged_by TEXT;

-- /topic/<slug> and /company/<slug> pages filter with array containment
-- (PostgREST: topics=cs.{policy}); GIN indexes serve that. At ~33,000 rows a
-- sequential scan would also do, so these are cheap insurance, not a need.
CREATE INDEX IF NOT EXISTS idx_headlines_topics ON headlines USING GIN (topics);
CREATE INDEX IF NOT EXISTS idx_headlines_companies ON headlines USING GIN (companies);

-- Reverse:
-- DROP INDEX IF EXISTS idx_headlines_topics;
-- DROP INDEX IF EXISTS idx_headlines_companies;
-- ALTER TABLE headlines DROP COLUMN topics, DROP COLUMN companies,
--   DROP COLUMN companies_other, DROP COLUMN tagged_by;
