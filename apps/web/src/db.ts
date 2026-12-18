import postgres from "postgres";
import type { FeeTier, KnownPool, MarketSession, ValuedPool, Verdict } from "@kizui/sdk";
import { MAX_READING_GAP_SECONDS } from "./history.ts";

/*
 * Every query the app and the snapshot worker run. All values go through
 * postgres.js tagged templates, so they are always bound parameters.
 *
 * Row fields have the same names as their columns. BIGINT and NUMERIC(40,0)
 * columns are bigint in both directions.
 *
 * Hyperdrive may answer a plain SELECT from a cache up to a minute old. The
 * checks that must be current (API keys, rate limits) are writes, which it
 * never caches.
 */

const types = {
  bigint: postgres.BigInt,
  // Whole-number NUMERIC columns only. A fractional value throws here instead
  // of losing digits, so select it as text.
  numeric: {
    to: 1700,
    from: [1700],
    serialize: (x: bigint) => x.toString(),
    parse: (x: string) => BigInt(x),
  },
};

type Types = { bigint: bigint; numeric: bigint };
export type Db = postgres.Sql<Types>;
type Tx = postgres.TransactionSql<Types>;

/**
 * Opens a connection through the Hyperdrive binding: `openDb(env.DB)`. Open
 * one per request. Workers cannot share a socket between requests, and
 * Hyperdrive keeps the real pool.
 */
export function openDb(binding: { readonly connectionString: string }): Db {
  return postgres(binding.connectionString, { max: 5, fetch_types: false, prepare: true, types });
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export interface NewSnapshot {
  readonly block_number: bigint;
  readonly rpc_url: string;
  readonly equity_source: string;
  readonly equity_session: MarketSession;
  /** The oldest equity price used, so the snapshot never looks fresher than it is. */
  readonly equity_at: Date;
  readonly eth_usd_e18: bigint;
  readonly gas_price_wei: bigint;
}

export interface NewQuote {
  readonly symbol: string;
  readonly token_address: string;
  /** null when the chain read failed. */
  readonly ui_multiplier: bigint | null;
  readonly wall_st_e18: bigint | null;
  readonly best_pool: string | null;
  readonly best_fee_tier: number | null;
  readonly net_price_e18: bigint | null;
  readonly net_spread_bps: bigint | null;
  readonly round_trip_micro: bigint | null;
  readonly verdict: Verdict;
  readonly quote_size_micro: bigint;
}

export interface SnapshotRun {
  readonly snapshot: NewSnapshot;
  readonly quotes: readonly NewQuote[];
  /** The universe this run read, and the block it has been searched up to. */
  readonly pools: readonly ValuedPool[];
  readonly scannedTo: bigint;
}

export interface SkippedQuote {
  readonly symbol: string;
  readonly token_address: string;
  readonly reason: string;
}

const MAX_BIGINT = 2n ** 63n - 1n;
const MAX_NUMERIC_40 = 10n ** 40n - 1n;

const fits = (x: bigint | null, max: bigint) => x === null || (x <= max && x >= -max);

/** Why a quote cannot be stored, or null when it can. */
function unstorable(q: NewQuote): string | null {
  if (q.ui_multiplier === null) return "ui_multiplier could not be read";
  // History holds readings. Not having a price is not a reading.
  if (q.verdict === "UNPRICED" || q.net_spread_bps === null) return "unpriced";
  for (const column of ["ui_multiplier", "wall_st_e18", "net_price_e18"] as const) {
    if (!fits(q[column], MAX_NUMERIC_40)) return `${column} does not fit its column`;
  }
  for (const column of ["net_spread_bps", "round_trip_micro", "quote_size_micro"] as const) {
    if (!fits(q[column], MAX_BIGINT)) return `${column} does not fit its column`;
  }
  return null;
}

/**
 * Splits quotes into the ones history can hold and the ones it cannot.
 *
 * Anyone can deploy a token that reports an absurd multiplier or copies a real
 * symbol. Such a quote is skipped and reported instead of failing the whole
 * snapshot. Where two tokens share a symbol the first one is kept, so pass
 * quotes in discovery order, deepest liquidity first.
 */
export function storableQuotes(quotes: readonly NewQuote[]): { rows: NewQuote[]; skipped: SkippedQuote[] } {
  const rows: NewQuote[] = [];
  const skipped: SkippedQuote[] = [];
  const symbols = new Set<string>();
  for (const q of quotes) {
    const reason = unstorable(q) ?? (symbols.has(q.symbol) ? "another token in this snapshot has the same symbol" : null);
    if (reason) {
      skipped.push({ symbol: q.symbol, token_address: q.token_address, reason });
      continue;
    }
    symbols.add(q.symbol);
    rows.push(q);
  }
  return { rows, skipped };
}

/**
 * Stores one snapshot, its quotes and the universe it was made from in one
 * transaction: all of it lands or none of it does. With no storable quote
 * nothing is written and the id is null.
 */
export async function saveSnapshot(
  sql: Db,
  run: SnapshotRun,
): Promise<{ readonly id: bigint | null; readonly stored: number; readonly skipped: readonly SkippedQuote[] }> {
  const { rows, skipped } = storableQuotes(run.quotes);
  if (rows.length === 0) return { id: null, stored: 0, skipped };

  const { snapshot } = run;
  const id = await sql.begin(async (tx) => {
    await writeUniverse(tx, run.pools, run.scannedTo);
    const [saved] = await tx<Array<{ id: bigint }>>`
      INSERT INTO snapshots
        (block_number, rpc_url, equity_source, equity_session, equity_at, eth_usd_e18, gas_price_wei)
      VALUES
        (${snapshot.block_number}, ${snapshot.rpc_url}, ${snapshot.equity_source}, ${snapshot.equity_session},
         ${snapshot.equity_at}, ${snapshot.eth_usd_e18}, ${snapshot.gas_price_wei})
      RETURNING id`;
    const snapshot_id = saved!.id;
    await tx`
      INSERT INTO stock_quotes ${tx(
        rows.map((q) => ({ ...q, snapshot_id })),
        "snapshot_id",
        "symbol",
        "token_address",
        "ui_multiplier",
        "wall_st_e18",
        "best_pool",
        "best_fee_tier",
        "net_price_e18",
        "net_spread_bps",
        "round_trip_micro",
        "verdict",
        "quote_size_micro",
      )}`;
    return snapshot_id;
  });
  return { id, stored: rows.length, skipped };
}

export interface NewestSnapshot {
  readonly id: bigint;
  readonly taken_at: Date;
  readonly age_seconds: bigint;
  readonly block_number: bigint;
  readonly rpc_url: string;
  readonly equity_source: string;
  readonly equity_session: MarketSession;
  readonly equity_at: Date;
}

/** The newest snapshot, or null when none has been taken. */
export async function getNewestSnapshot(sql: Db): Promise<NewestSnapshot | null> {
  const [snapshot] = await sql<NewestSnapshot[]>`
    SELECT id, taken_at, floor(extract(epoch FROM now() - taken_at))::bigint AS age_seconds,
           block_number, rpc_url, equity_source, equity_session, equity_at
    FROM snapshots
    ORDER BY taken_at DESC, id DESC
    LIMIT 1`;
  return snapshot ?? null;
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export interface StoredReading {
  readonly taken_at: Date;
  readonly block_number: bigint;
  readonly equity_session: MarketSession;
  readonly net_price_e18: bigint | null;
  readonly wall_st_e18: bigint | null;
  readonly net_spread_bps: bigint | null;
  readonly verdict: Verdict;
}

export interface StoredHour {
  readonly hour_start: Date;
  readonly reading_count: bigint;
  readonly profitable_count: bigint;
  readonly min_net_spread_bps: bigint | null;
  readonly max_net_spread_bps: bigint | null;
  /** Decimal string with four places, for display. */
  readonly mean_net_spread_bps: string | null;
  readonly first_at: Date;
  readonly last_at: Date;
  readonly first_run: bigint;
  readonly last_run: bigint;
  readonly longest_run: bigint;
}

export interface StoredHistory {
  readonly token_address: string;
  /** Oldest first. Every hour is older than every reading. */
  readonly hours: readonly StoredHour[];
  readonly readings: readonly StoredReading[];
}

/**
 * What was stored for one stock at one quote size over the last `days` days:
 * five-minute readings for the last seven, hourly summaries before that. null
 * when the symbol has never been stored.
 *
 * Should a symbol have belonged to two tokens, only the newest one is
 * returned, so that two different tokens are never read as one history.
 */
export async function getHistory(sql: Db, symbol: string, days: number, quoteSizeMicro: bigint): Promise<StoredHistory | null> {
  const [token] = await sql<Array<{ token_address: string }>>`
    SELECT token_address FROM (
      (SELECT q.token_address, s.taken_at AS seen_at
       FROM stock_quotes q JOIN snapshots s ON s.id = q.snapshot_id
       WHERE q.symbol = ${symbol} ORDER BY q.snapshot_id DESC LIMIT 1)
      UNION ALL
      (SELECT token_address, last_at AS seen_at
       FROM stock_quotes_hourly
       WHERE symbol = ${symbol} ORDER BY hour_start DESC LIMIT 1)
    ) newest
    ORDER BY seen_at DESC
    LIMIT 1`;
  if (!token) return null;
  // One transaction, so a rollup between the two reads cannot hide or repeat rows.
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const hours = await tx<StoredHour[]>`
      SELECT hour_start, reading_count, profitable_count, min_net_spread_bps, max_net_spread_bps,
             mean_net_spread_bps::text AS mean_net_spread_bps, first_at, last_at, first_run, last_run, longest_run
      FROM stock_quotes_hourly
      WHERE token_address = ${token.token_address} AND quote_size_micro = ${quoteSizeMicro}
        AND hour_start >= now() - make_interval(days => ${days})
      ORDER BY hour_start`;
    const readings = await tx<StoredReading[]>`
      SELECT s.taken_at, s.block_number, s.equity_session, q.net_price_e18, q.wall_st_e18, q.net_spread_bps, q.verdict
      FROM stock_quotes q
      JOIN snapshots s ON s.id = q.snapshot_id
      WHERE q.symbol = ${symbol} AND q.token_address = ${token.token_address} AND q.quote_size_micro = ${quoteSizeMicro}
        AND s.taken_at >= now() - make_interval(days => ${days})
      ORDER BY s.taken_at`;
    return { token_address: token.token_address, hours: [...hours], readings: [...readings] };
  });
}

/**
 * Collapses stock_quotes older than seven days into stock_quotes_hourly. Run
 * by the snapshot worker once an hour; safe to run at any time.
 *
 * One statement does both halves: the summary is built from the rows the
 * DELETE returns, so a row cannot be deleted without being counted, and a
 * failure undoes both. Only whole hours are taken, so each hour is written
 * once. The snapshots stay.
 */
export async function rollupStockQuotes(sql: Db): Promise<{ collapsed: bigint; hours: bigint }> {
  const [result] = await sql<Array<{ collapsed: bigint; hours: bigint }>>`
    WITH moved AS (
      DELETE FROM stock_quotes q
      USING snapshots s
      WHERE s.id = q.snapshot_id
        AND s.taken_at < date_trunc('hour', now() - interval '7 days', 'UTC')
      RETURNING q.token_address, q.symbol, q.quote_size_micro, q.net_spread_bps, s.taken_at,
                q.verdict = 'PROFITABLE' AS won, date_trunc('hour', s.taken_at, 'UTC') AS hour_start
    ), stepped AS (
      SELECT *, CASE WHEN won = lag(won) OVER w
                      AND taken_at - lag(taken_at) OVER w <= make_interval(secs => ${MAX_READING_GAP_SECONDS})
                     THEN 0 ELSE 1 END AS starts_run
      FROM moved
      WINDOW w AS (PARTITION BY token_address, hour_start, quote_size_micro ORDER BY taken_at)
    ), numbered AS (
      SELECT *, sum(starts_run) OVER (PARTITION BY token_address, hour_start, quote_size_micro ORDER BY taken_at) AS run_no
      FROM stepped
    ), runs AS (
      SELECT token_address, hour_start, quote_size_micro, run_no, won, count(*) AS run_length,
             max(run_no) OVER (PARTITION BY token_address, hour_start, quote_size_micro) AS last_run_no
      FROM numbered
      GROUP BY token_address, hour_start, quote_size_micro, run_no, won
    ), run_totals AS (
      SELECT token_address, hour_start, quote_size_micro,
             COALESCE(max(run_length) FILTER (WHERE won AND run_no = 1), 0) AS first_run,
             COALESCE(max(run_length) FILTER (WHERE won AND run_no = last_run_no), 0) AS last_run,
             COALESCE(max(run_length) FILTER (WHERE won), 0) AS longest_run
      FROM runs
      GROUP BY token_address, hour_start, quote_size_micro
    ), totals AS (
      SELECT token_address, max(symbol) AS symbol, hour_start, quote_size_micro,
             count(*) AS reading_count, count(net_spread_bps) AS priced_count,
             count(*) FILTER (WHERE won) AS profitable_count,
             min(net_spread_bps) AS min_bps, max(net_spread_bps) AS max_bps, sum(net_spread_bps) AS total_bps,
             min(taken_at) AS first_at, max(taken_at) AS last_at
      FROM moved
      GROUP BY token_address, hour_start, quote_size_micro
    ), written AS (
      INSERT INTO stock_quotes_hourly
        (token_address, symbol, hour_start, quote_size_micro, reading_count, priced_count, profitable_count,
         min_net_spread_bps, max_net_spread_bps, net_spread_bps_total, first_at, last_at, first_run, last_run, longest_run)
      SELECT t.token_address, t.symbol, t.hour_start, t.quote_size_micro, t.reading_count, t.priced_count, t.profitable_count,
             t.min_bps, t.max_bps, t.total_bps, t.first_at, t.last_at, r.first_run, r.last_run, r.longest_run
      FROM totals t
      JOIN run_totals r USING (token_address, hour_start, quote_size_micro)
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM moved) AS collapsed, (SELECT count(*) FROM written) AS hours`;
  return result!;
}

// ---------------------------------------------------------------------------
// The discovered universe
// ---------------------------------------------------------------------------

async function writeUniverse(tx: Tx, pools: readonly ValuedPool[], scannedTo: bigint): Promise<void> {
  if (pools.length > 0) {
    const last_seen = new Date();
    const rows = pools.map((p) => ({
      token_address: p.stockToken,
      quote_token: p.quoteToken,
      fee_tier: p.fee,
      pool_address: p.address,
      last_seen,
      liquidity_micro: fits(p.liquidityUsdE6, MAX_BIGINT) ? p.liquidityUsdE6 : null,
    }));
    await tx`
      INSERT INTO pools ${tx(rows, "token_address", "quote_token", "fee_tier", "pool_address", "last_seen", "liquidity_micro")}
      ON CONFLICT (pool_address) DO UPDATE SET
        last_seen = EXCLUDED.last_seen,
        liquidity_micro = EXCLUDED.liquidity_micro`;
  }
  await tx`
    INSERT INTO scan_progress (id, scanned_to) VALUES (1, ${scannedTo})
    ON CONFLICT (id) DO UPDATE SET
      scanned_to = GREATEST(scan_progress.scanned_to, EXCLUDED.scanned_to),
      updated_at = now()`;
}

/**
 * Records every pool a discovery run read, and how far it searched. last_seen
 * is when the pool was last read on chain; liquidity_micro is null when it had
 * no usable liquidity then.
 */
export async function saveUniverse(sql: Db, pools: readonly ValuedPool[], scannedTo: bigint): Promise<void> {
  await sql.begin((tx) => writeUniverse(tx, pools, scannedTo));
}

/** The stored universe, or null when discovery has never been run. */
export async function getUniverse(sql: Db): Promise<{ pools: KnownPool[]; scannedTo: bigint } | null> {
  const [progress] = await sql<Array<{ scanned_to: bigint }>>`SELECT scanned_to FROM scan_progress`;
  if (!progress) return null;
  const rows = await sql<Array<{ pool_address: string; token_address: string; quote_token: string; fee_tier: number }>>`
    SELECT pool_address, token_address, quote_token, fee_tier FROM pools`;
  return {
    scannedTo: progress.scanned_to,
    pools: rows.map((r) => ({
      address: r.pool_address as KnownPool["address"],
      stockToken: r.token_address as KnownPool["address"],
      quoteToken: r.quote_token as KnownPool["address"],
      fee: r.fee_tier as FeeTier,
    })),
  };
}

export interface PoolRow {
  readonly token_address: string;
  readonly quote_token: string;
  readonly fee_tier: number;
  readonly pool_address: string;
  readonly first_seen: Date;
  readonly last_seen: Date;
  readonly last_seen_age_seconds: bigint;
  readonly liquidity_micro: bigint | null;
}

/** Every stored pool, deepest first. */
export async function getPools(sql: Db): Promise<PoolRow[]> {
  const rows = await sql<PoolRow[]>`
    SELECT token_address, quote_token, fee_tier, pool_address, first_seen, last_seen,
           floor(extract(epoch FROM now() - last_seen))::bigint AS last_seen_age_seconds, liquidity_micro
    FROM pools
    ORDER BY liquidity_micro DESC NULLS LAST, pool_address`;
  return [...rows];
}

// ---------------------------------------------------------------------------
// API access
// ---------------------------------------------------------------------------

/** Looks up a live API key by its sha-256 hash and marks it used. null when unknown or revoked. */
export async function authenticateApiKey(sql: Db, keyHash: string): Promise<{ prefix: string; rate_per_min: number } | null> {
  const [key] = await sql<Array<{ prefix: string; rate_per_min: number }>>`
    UPDATE api_keys
    SET last_used_at = now()
    WHERE key_hash = ${keyHash} AND revoked_at IS NULL
    RETURNING prefix, rate_per_min`;
  return key ?? null;
}

/**
 * Counts one request by `caller` (an IP or a key hash) in the window that
 * starts at `windowStart` and returns the total so far, this one included.
 */
export async function countRequest(sql: Db, caller: string, windowStart: Date): Promise<bigint> {
  const [row] = await sql<Array<{ count: bigint }>>`
    INSERT INTO rate_limits (bucket, window_start, count)
    VALUES (${`${caller}:${windowStart.toISOString()}`}, ${windowStart}, 1)
    ON CONFLICT (bucket) DO UPDATE SET count = rate_limits.count + 1
    RETURNING count`;
  return row!.count;
}

export interface AuditEntry {
  readonly route: string;
  readonly status: number;
  readonly key_prefix: string | null;
  readonly duration_ms: number;
  readonly block_number: bigint | null;
}

/** Records one API request. */
export async function writeAudit(sql: Db, entry: AuditEntry): Promise<void> {
  await sql`
    INSERT INTO audit_log (route, status, key_prefix, duration_ms, block_number)
    VALUES (${entry.route}, ${entry.status}, ${entry.key_prefix}, ${entry.duration_ms}, ${entry.block_number})`;
}
