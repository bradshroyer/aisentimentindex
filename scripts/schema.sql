-- Run this in Supabase SQL Editor to create the tables.
-- For existing databases, apply migrations in scripts/migrations/ instead.

-- Normalize curly quotes, en/em dashes, then trim. Must stay in sync with
-- normalize_text() in scripts/fetch_and_build.py.
CREATE OR REPLACE FUNCTION normalize_title(t text) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $func$
  SELECT trim(
    replace(
      translate(
        t,
        U&'\2018\2019\201A\201B\201C\201D\201E\201F\2013',
        $$''''""""-$$
      ),
      U&'\2014',
      '--'
    )
  )
$func$;

CREATE TABLE headlines (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  title_normalized TEXT GENERATED ALWAYS AS (normalize_title(title)) STORED,
  summary TEXT,
  url TEXT,
  source TEXT NOT NULL,
  date DATE NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL,
  score_raw FLOAT NOT NULL,
  score FLOAT NOT NULL,
  scored_by TEXT,  -- 'vader' | CLAUDE_MODEL id; NULL = unknown (pre-migration)
  about_ai BOOLEAN,  -- false = AI incidental, left out of the index; NULL = not judged
  rationale TEXT,  -- the scorer's one-line reason for `score`; NULL for VADER/older rows
  -- Migration 009 (NOT YET APPLIED to the live database as of 2026-12-02;
  -- written by scripts/tag_topics.py only, never by ingest or rescore):
  topics TEXT[],           -- 1-2 slugs from data/topics.json, main first; NULL = not tagged
  companies TEXT[],        -- canonical names from data/topics.json; '{}' = none named
  companies_other TEXT[],  -- other companies as the model wrote them; not canonical
  tagged_by TEXT,          -- model id that produced the tags; NULL = not tagged
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(title_normalized, source, date)
);

CREATE TABLE daily_scores (
  date DATE PRIMARY KEY,
  mean FLOAT NOT NULL,
  count INT NOT NULL,
  pos INT NOT NULL,
  neg INT NOT NULL,
  neu INT NOT NULL,
  sources JSONB NOT NULL DEFAULT '[]',
  by_source JSONB NOT NULL DEFAULT '{}'
);

-- Per-feed health: consecutive zero-entry runs per source, written by
-- fetch_and_build.py. A feed dark for ~2 days fails the workflow so the
-- ingestion-failure issue fires. (Migration 005.)
CREATE TABLE feed_health (
  source TEXT PRIMARY KEY,
  last_ok TIMESTAMPTZ,
  consecutive_failures INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for common queries
CREATE INDEX idx_headlines_date ON headlines(date);
CREATE INDEX idx_headlines_source ON headlines(source);
CREATE INDEX idx_headlines_date_source ON headlines(date, source);
CREATE INDEX idx_headlines_date_timestamp ON headlines(date, timestamp DESC);
CREATE INDEX idx_headlines_topics ON headlines USING GIN (topics);        -- migration 009
CREATE INDEX idx_headlines_companies ON headlines USING GIN (companies);  -- migration 009

-- Enable Row Level Security
ALTER TABLE headlines ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_health ENABLE ROW LEVEL SECURITY;
-- feed_health gets no policies: not publicly readable, service-role writes only.

-- Public read access (anon + authenticated)
CREATE POLICY "Allow public read access on headlines"
  ON headlines FOR SELECT
  USING (true);

CREATE POLICY "Allow public read access on daily_scores"
  ON daily_scores FOR SELECT
  USING (true);

-- No write policies on headlines/daily_scores.
-- Python scripts use the service role key, which bypasses RLS entirely.
