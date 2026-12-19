-- Consistency checks. Paste into the Neon SQL editor, or run with psql -f.

-- 1. Rows per table.
SELECT 'snapshots' AS table_name, count(*) AS row_count FROM snapshots
UNION ALL SELECT 'stock_quotes', count(*) FROM stock_quotes
UNION ALL SELECT 'stock_quotes_hourly', count(*) FROM stock_quotes_hourly
UNION ALL SELECT 'latest_spreads', count(*) FROM latest_spreads
UNION ALL SELECT 'pools', count(*) FROM pools
UNION ALL SELECT 'scan_progress', count(*) FROM scan_progress
UNION ALL SELECT 'api_keys', count(*) FROM api_keys
UNION ALL SELECT 'rate_limits', count(*) FROM rate_limits
UNION ALL SELECT 'audit_log', count(*) FROM audit_log
UNION ALL SELECT '_migrations', count(*) FROM _migrations
ORDER BY table_name;

-- 2. Newest snapshot and its age. No row means no snapshot has been taken.
SELECT id, taken_at, now() - taken_at AS age, block_number, equity_session, equity_at
FROM snapshots
ORDER BY taken_at DESC, id DESC
LIMIT 1;

-- 3. Stocks that were PROFITABLE at least once in the last 24 hours. Read it
--    beside snapshots_checked: zero out of zero snapshots says nothing.
SELECT count(DISTINCT q.symbol) FILTER (WHERE q.verdict = 'PROFITABLE') AS profitable_stocks,
       count(DISTINCT q.symbol) AS stocks_checked,
       count(DISTINCT s.id) AS snapshots_checked
FROM snapshots s
LEFT JOIN stock_quotes q ON q.snapshot_id = s.id
WHERE s.taken_at >= now() - interval '24 hours';

-- 4. stock_quotes rows that point at a missing snapshot. Must be 0.
SELECT count(*) AS orphaned_quotes
FROM stock_quotes q
WHERE NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.id = q.snapshot_id);
