/** The snapshot worker's cron interval. */
export const SNAPSHOT_INTERVAL_SECONDS = 300;

/**
 * Two readings further apart than this have a missing snapshot between them.
 * Nobody knows what the stock did in that gap, so a run of PROFITABLE
 * readings ends there instead of being assumed to continue.
 */
export const MAX_READING_GAP_SECONDS = (SNAPSHOT_INTERVAL_SECONDS * 3) / 2;

/**
 * Consecutive readings of one stock: five-minute readings with one verdict and no gap, or a whole
 * hour after the rollup. The run fields are enough to join segments without the readings they were
 * made from.
 * @typedef {object} HistorySegment
 * @property {bigint} reading_count
 * @property {bigint} profitable_count
 * @property {bigint | null} min_net_spread_bps
 * @property {Date} first_at When the first and last readings were taken.
 * @property {Date} last_at
 * @property {bigint} first_run Unbroken PROFITABLE readings at the start, at the end, and the longest anywhere.
 * @property {bigint} last_run
 * @property {bigint} longest_run
 */

/**
 * @typedef {object} HistorySummary
 * @property {bigint} readings
 * @property {bigint} profitable
 * @property {bigint | null} bestNetSpreadBps null when nothing was read.
 * @property {bigint} longestProfitableRun Longest unbroken run, counted in snapshots.
 * @property {bigint | null} longestProfitableRunMinutes From the first to the last snapshot of that run, by the five-minute schedule. 0 for a run of one, null when there was none.
 */

/**
 * A segment as Postgres writes it: how many readings, how many of them PROFITABLE, the lowest net
 * spread, when the first and the last were taken, and an hour's three runs. Without those, every
 * reading in it had the same verdict.
 * @typedef {[ readings:string, profitable:string, minBps:string | null, firstAt:string, lastAt:string, firstRun?:string, lastRun?:string, longestRun?:string, ]} Stretch
 */

/**
 * @param {Stretch} options
 * @returns {HistorySegment}
 */
export function segmentOf([readings, profitable, minBps, firstAt, lastAt, firstRun, lastRun, longestRun]) {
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

/**
 * Summarises segments given oldest first.
 * @param {HistorySegment[]} segments
 * @returns {HistorySummary}
 */
export function summarizeHistory(segments) {
  let readings = 0n;
  let profitable = 0n;
  let best = null;
  let longest = 0n;
  let open = 0n; // the PROFITABLE run still going at the end of the previous segment
  let previousEnd = null;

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
