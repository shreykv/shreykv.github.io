-- Run once in the Supabase SQL editor before publishing the ten-strategy screener.
-- Adds columns only; existing data is untouched and it's safe to run twice.
ALTER TABLE screener_picks ADD COLUMN IF NOT EXISTS qualifies BOOLEAN;
ALTER TABLE screener_picks ADD COLUMN IF NOT EXISTS price_to_sales REAL;
ALTER TABLE screener_picks ADD COLUMN IF NOT EXISTS revenue_growth_3y REAL;

CREATE INDEX IF NOT EXISTS idx_screener_picks_qualifies
  ON screener_picks (snapshot_id, strategy_key) WHERE qualifies;

-- Views fix their column list when created, so rebuild this one to include them.
DROP VIEW IF EXISTS screener_latest_picks;
CREATE VIEW screener_latest_picks WITH (security_invoker = true) AS
SELECT p.*, s.created_at AS snapshot_created_at
FROM screener_picks p
JOIN screener_snapshots s ON s.id = p.snapshot_id
WHERE s.id = (SELECT id FROM screener_snapshots ORDER BY created_at DESC LIMIT 1)
ORDER BY p.strategy_key, p.rank;
GRANT SELECT ON screener_latest_picks TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
