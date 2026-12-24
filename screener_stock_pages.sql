-- Run once in the Supabase SQL editor before publishing the stock pages and
-- strategy builder. Adds one table; existing data is untouched. Safe to run twice.
--
-- One row per S&P 500 stock, latest good week only. Like the other screener
-- tables: anyone can read, only the publisher (service_role) can write.
CREATE TABLE IF NOT EXISTS screener_stocks (
  ticker        TEXT PRIMARY KEY,
  snapshot_id   BIGINT NOT NULL REFERENCES screener_snapshots(id) ON DELETE CASCADE,
  name          TEXT,
  sector        TEXT,
  industry      TEXT,
  metrics       JSONB NOT NULL DEFAULT '{}'::jsonb,
  weekly_prices JSONB NOT NULL DEFAULT '[]'::jsonb   -- [["2026-12-23", 140.57], ...]
);

ALTER TABLE screener_stocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read screener_stocks" ON screener_stocks;
CREATE POLICY "Public read screener_stocks"
  ON screener_stocks FOR SELECT
  USING (true);

GRANT SELECT ON screener_stocks TO anon, authenticated;
GRANT ALL    ON screener_stocks TO service_role;

-- The stock page looks up one stock's history across every week.
CREATE INDEX IF NOT EXISTS idx_screener_picks_ticker
  ON screener_picks (ticker) WHERE qualifies;

NOTIFY pgrst, 'reload schema';
