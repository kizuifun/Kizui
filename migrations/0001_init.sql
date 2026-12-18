-- Every money amount, token amount, block number and running total is at least
-- eight bytes: INTEGER would overflow at 2,147.48 USD in micro-units.
--
-- 1e18 fixed-point prices are NUMERIC(40,0), not BIGINT: BIGINT stops at
-- 9,223,372,036,854,775,807, which is 9.22 USD at 1e18.

CREATE TABLE snapshots (
  id              BIGSERIAL PRIMARY KEY,
  taken_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  block_number    BIGINT NOT NULL,
  rpc_url         TEXT NOT NULL,
  equity_source   TEXT NOT NULL,
  equity_session  TEXT NOT NULL,            -- PRE_MARKET, REGULAR, AFTER_HOURS, CLOSED
  equity_at       TIMESTAMPTZ NOT NULL,     -- oldest equity price used in the snapshot
  eth_usd_e18     NUMERIC(40,0) NOT NULL,
  gas_price_wei   BIGINT NOT NULL
);

-- One row per stock per snapshot.
CREATE TABLE stock_quotes (
  snapshot_id       BIGINT NOT NULL REFERENCES snapshots (id) ON DELETE CASCADE,
  symbol            TEXT NOT NULL,
  token_address     TEXT NOT NULL,
  ui_multiplier     NUMERIC(40,0) NOT NULL, -- exact, never float
  wall_st_e18       NUMERIC(40,0),
  best_pool         TEXT,
  best_fee_tier     INTEGER,
  net_price_e18     NUMERIC(40,0),
  net_spread_bps    BIGINT,                 -- a nearly empty pool can quote past four bytes
  round_trip_micro  BIGINT,
  verdict           TEXT NOT NULL,          -- PROFITABLE, MARGINAL, NOT_PROFITABLE, UNPRICED
  quote_size_micro  BIGINT NOT NULL,
  PRIMARY KEY (snapshot_id, symbol)
);

-- The discovered universe.
CREATE TABLE pools (
  token_address    TEXT NOT NULL,
  quote_token      TEXT NOT NULL,
  fee_tier         INTEGER NOT NULL,
  pool_address     TEXT PRIMARY KEY,
  first_seen       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen        TIMESTAMPTZ NOT NULL,
  liquidity_micro  BIGINT
);

CREATE TABLE api_keys (
  key_hash      TEXT PRIMARY KEY,           -- sha-256 of the key, never the key
  label         TEXT NOT NULL,
  prefix        TEXT NOT NULL,              -- first 8 characters, for display only
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  rate_per_min  INTEGER NOT NULL DEFAULT 60
);

CREATE TABLE rate_limits (
  bucket        TEXT PRIMARY KEY,           -- ip or key hash plus window
  window_start  TIMESTAMPTZ NOT NULL,
  count         BIGINT NOT NULL             -- a running total
);

CREATE TABLE audit_log (
  id            BIGSERIAL PRIMARY KEY,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  route         TEXT NOT NULL,
  status        INTEGER NOT NULL,
  key_prefix    TEXT,
  duration_ms   INTEGER,
  block_number  BIGINT
);

CREATE INDEX snapshots_taken_at_idx ON snapshots (taken_at DESC);
CREATE INDEX stock_quotes_symbol_idx ON stock_quotes (symbol, snapshot_id DESC);
CREATE INDEX stock_quotes_profitable_idx ON stock_quotes (verdict) WHERE verdict = 'PROFITABLE';
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
