import { parseFixed } from "@kizui/sdk";
import { ApiError, apiRoute, decimal } from "../../../src/api.ts";
import { getHistory, getNewestSnapshot } from "../../../src/db.ts";
import { readingSegment, summarizeHistory } from "../../../src/history.ts";
import { DEFAULT_SIZE_E6 } from "../../../src/market.ts";

export const dynamic = "force-dynamic";

const DEFAULT_DAYS = "7";
const MAX_DAYS = 30n;

/** Everything here was stored by the snapshot worker. Nothing is read from the chain. */
export const GET = apiRoute(async (ctx) => {
  const symbol = (ctx.params.get("symbol") ?? "").trim().toUpperCase();
  if (!symbol) throw new ApiError("UNKNOWN_SYMBOL", "symbol is required");
  const days = parseFixed(ctx.params.get("days") ?? DEFAULT_DAYS, 0);
  if (days === null || days < 1n || days > MAX_DAYS) throw new ApiError("BAD_PARAM", "days must be a whole number from 1 to 30");

  const stored = await getHistory(ctx.sql, symbol, Number(days), DEFAULT_SIZE_E6);
  if (!stored) throw new ApiError("UNKNOWN_SYMBOL", `no history has been stored for ${symbol}`);

  const newest = await getNewestSnapshot(ctx.sql);
  if (newest) {
    ctx.meta.blockNumber = newest.block_number;
    ctx.meta.rpc = newest.rpc_url;
    ctx.meta.equitySource = newest.equity_source;
    ctx.meta.equitySession = newest.equity_session;
    ctx.meta.equityAt = newest.equity_at.toISOString();
  }

  const summary = summarizeHistory([
    ...stored.hours,
    ...stored.readings.map((r) => readingSegment(r.taken_at, r.net_spread_bps, r.verdict === "PROFITABLE")),
  ]);
  return {
    symbol,
    token: stored.token_address,
    days: Number(days),
    usdSize: decimal(DEFAULT_SIZE_E6, 6),
    summary: {
      // Read the other three beside this one: none out of none says nothing.
      snapshots: summary.readings.toString(),
      profitableSnapshots: summary.profitable.toString(),
      bestNetSpreadBps: summary.bestNetSpreadBps?.toString() ?? null,
      longestProfitableRun: summary.longestProfitableRun.toString(),
    },
    // Five-minute readings, kept for seven days.
    readings: stored.readings.map((r) => ({
      takenAt: r.taken_at.toISOString(),
      blockNumber: r.block_number.toString(),
      equitySession: r.equity_session,
      netSpreadBps: r.net_spread_bps?.toString() ?? null,
      netPricePerShare: decimal(r.net_price_e18, 18),
      wallStPrice: decimal(r.wall_st_e18, 18),
      verdict: r.verdict,
    })),
    // Older than that: one row an hour.
    hourly: stored.hours.map((h) => ({
      hourStart: h.hour_start.toISOString(),
      snapshots: h.reading_count.toString(),
      profitableSnapshots: h.profitable_count.toString(),
      minNetSpreadBps: h.min_net_spread_bps?.toString() ?? null,
      maxNetSpreadBps: h.max_net_spread_bps?.toString() ?? null,
      meanNetSpreadBps: h.mean_net_spread_bps,
    })),
  };
});
