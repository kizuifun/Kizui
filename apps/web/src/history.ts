/** The snapshot worker's cron interval. */
export const SNAPSHOT_INTERVAL_SECONDS = 300;

/**
 * Two readings further apart than this have a missing snapshot between them.
 * Nobody knows what the stock did in that gap, so a run of PROFITABLE
 * readings ends there instead of being assumed to continue.
 */
export const MAX_READING_GAP_SECONDS = (SNAPSHOT_INTERVAL_SECONDS * 3) / 2;

/**
 * Consecutive readings of one stock: a single five-minute reading, or a whole
 * hour after the rollup. The run fields are enough to join segments without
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

/** One stored reading as a segment. */
export function readingSegment(takenAt: Date, netSpreadBps: bigint | null, profitable: boolean): HistorySegment {
  const run = profitable ? 1n : 0n;
  return {
    reading_count: 1n,
    profitable_count: run,
    min_net_spread_bps: netSpreadBps,
    first_at: takenAt,
    last_at: takenAt,
    first_run: run,
    last_run: run,
    longest_run: run,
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
