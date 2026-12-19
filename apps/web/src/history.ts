/** The snapshot worker's cron interval. */
export const SNAPSHOT_INTERVAL_SECONDS = 300;

/**
 * Two readings further apart than this have a missing snapshot between them.
 * Nobody knows what the stock did in that gap, so a run of PROFITABLE
 * readings ends there instead of being assumed to continue.
 */
export const MAX_READING_GAP_SECONDS = (SNAPSHOT_INTERVAL_SECONDS * 3) / 2;

/**
 * Consecutive readings of one stock: five-minute readings with one verdict and no gap,
 * or a whole hour after the rollup. The run fields are enough to join segments without
 * the readings they were made from.
 */
export interface HistorySegment {
  readonly reading_count: bigint;
  readonly profitable_count: bigint;
  readonly min_net_spread_bps: bigint | null;
  /** When the first and last readings were taken. */
  readonly first_at: Date;
  readonly last_at: Date;
  /** Unbroken PROFITABLE readings at the start, at the end, and the longest anywhere. */
  readonly first_run: bigint;
  readonly last_run: bigint;
  readonly longest_run: bigint;
}

export interface HistorySummary {
  readonly readings: bigint;
  readonly profitable: bigint;
  /** null when nothing was read. */
  readonly bestNetSpreadBps: bigint | null;
  /** Longest unbroken run, counted in snapshots. */
  readonly longestProfitableRun: bigint;
  /**
   * From the first to the last snapshot of that run, by the five-minute
   * schedule. 0 for a run of one, null when there was none.
   */
  readonly longestProfitableRunMinutes: bigint | null;
}

/**
 * A segment as Postgres writes it: how many readings, how many of them PROFITABLE, the
 * lowest net spread, when the first and the last were taken, and an hour's three runs.
 * Without those, every reading in it had the same verdict.
 */
export type Stretch = readonly [
  readings: string,
  profitable: string,
  minBps: string | null,
  firstAt: string,
  lastAt: string,
  firstRun?: string,
  lastRun?: string,
  longestRun?: string,
];

export function segmentOf([readings, profitable, minBps, firstAt, lastAt, firstRun, lastRun, longestRun]: Stretch): HistorySegment {
  return {
    reading_count: BigInt(readings),
    profitable_count: BigInt(profitable),
    min_net_spread_bps: minBps === null ? null : BigInt(minBps),
    first_at: new Date(firstAt),
    last_at: new Date(lastAt),
    first_run: BigInt(firstRun ?? profitable),
    last_run: BigInt(lastRun ?? profitable),
    longest_run: BigInt(longestRun ?? profitable),
  };
}

/** Summarises segments given oldest first. */
export function summarizeHistory(segments: readonly HistorySegment[]): HistorySummary {
  let readings = 0n;
  let profitable = 0n;
  let best: bigint | null = null;
  let longest = 0n;
  let open = 0n; // the PROFITABLE run still going at the end of the previous segment
  let previousEnd: Date | null = null;

  for (const s of segments) {
    readings += s.reading_count;
    profitable += s.profitable_count;
    if (s.min_net_spread_bps !== null && (best === null || s.min_net_spread_bps < best)) best = s.min_net_spread_bps;

    const adjoins =
      previousEnd !== null && s.first_at.getTime() - previousEnd.getTime() <= MAX_READING_GAP_SECONDS * 1000;
    const carried = adjoins ? open : 0n;
    for (const run of [carried + s.first_run, s.longest_run]) if (run > longest) longest = run;
    open = s.first_run === s.reading_count ? carried + s.first_run : s.last_run;
    previousEnd = s.last_at;
  }
  // A skipped snapshot ends a run, so the snapshots in one are exactly one interval apart.
  const minutes = longest === 0n ? null : (longest - 1n) * BigInt(SNAPSHOT_INTERVAL_SECONDS / 60);
  return { readings, profitable, bestNetSpreadBps: best, longestProfitableRun: longest, longestProfitableRunMinutes: minutes };
}
