-- Migration 008: the scorer's one-line reason for each score.
--
-- The scoring call now also returns `rationale`: one short sentence saying
-- why the story is good, bad or neutral for AI (or, for about_ai = false
-- rows, why AI is incidental). It makes each score auditable and is shown on
-- the day pages. NULL = no reason recorded (VADER fallback rows, and rows not
-- yet rescored since this column was added).
-- Run in the Supabase SQL Editor BEFORE deploying the code that writes it:
-- the ingest upsert and rescore.py both name this column and fail without it.

ALTER TABLE headlines ADD COLUMN IF NOT EXISTS rationale TEXT;

-- Reverse:
-- ALTER TABLE headlines DROP COLUMN rationale;
