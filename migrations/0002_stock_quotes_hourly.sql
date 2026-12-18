-- stock_quotes rows older than seven days, collapsed to one row per stock per
-- hour. Filled by rollupStockQuotes() in apps/web/src/db.ts.
--
-- A spread only means something at the size it was quoted for, so the size is
-- part of the key. With one quote size this is exactly one row per stock per hour.

CREATE TABLE stock_quotes_hourly (
  token_address         TEXT NOT NULL,
  symbol                TEXT NOT NULL,
  hour_start            TIMESTAMPTZ NOT NULL,   -- UTC hour
  quote_size_micro      BIGINT NOT NULL,
  reading_count         BIGINT NOT NULL,        -- every reading, UNPRICED included
  priced_count          BIGINT NOT NULL,        -- readings that had a net spread
  profitable_count      BIGINT NOT NULL,
  min_net_spread_bps    BIGINT,                 -- NULL when no reading was priced
  max_net_spread_bps    BIGINT,
  net_spread_bps_total  NUMERIC(40,0),          -- kept so the mean stays exact when rows merge
  mean_net_spread_bps   NUMERIC GENERATED ALWAYS AS
                          (round(net_spread_bps_total / NULLIF(priced_count, 0), 4)) STORED,
  PRIMARY KEY (token_address, hour_start, quote_size_micro)
);

CREATE INDEX stock_quotes_hourly_symbol_idx ON stock_quotes_hourly (symbol, hour_start DESC);
