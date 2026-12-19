-- What /api/spreads answers, worked out once by the snapshot worker and read
-- back as it is. Quoting every stock takes far more work than one web request
-- may do. One row, replaced in the same transaction as its snapshot.
CREATE TABLE latest_spreads (
  id           INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  snapshot_id  BIGINT NOT NULL REFERENCES snapshots (id) ON DELETE CASCADE,
  data         JSON NOT NULL            -- JSON and not JSONB: the text is sent on unchanged
);
