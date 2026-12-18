-- How far the factory has been searched for pools. One row. A full search takes
-- minutes, so the snapshot worker only looks at blocks after this one.
CREATE TABLE scan_progress (
  id          INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  scanned_to  BIGINT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- An hourly row cannot say how long a run of PROFITABLE readings lasted from
-- its count alone. These columns let runs be joined across hours exactly.
-- stock_quotes_hourly is empty until the first rollup, seven days after the
-- first snapshot, so the new columns need no default.
ALTER TABLE stock_quotes_hourly
  ADD COLUMN first_at     TIMESTAMPTZ NOT NULL,  -- first and last reading in the hour
  ADD COLUMN last_at      TIMESTAMPTZ NOT NULL,
  ADD COLUMN first_run    BIGINT NOT NULL,       -- PROFITABLE readings unbroken from the first one
  ADD COLUMN last_run     BIGINT NOT NULL,       -- and up to the last one
  ADD COLUMN longest_run  BIGINT NOT NULL;
