import {
  minAmountOut,
  parseFixed,
  quoteBuy,
  quoteSell,
  QuoteUnavailableError,
  routerCall,
  type PoolBuyQuote,
  type PoolSellQuote,
} from "@kizui/sdk";
import { ApiError, decimal, setChainMeta, type ApiContext } from "./api.ts";
import { getHistory, getNewestSnapshot } from "./db.ts";
import { readingSegment, summarizeHistory } from "./history.ts";
import { liveSpreads, liveStocks, wallStreetFor } from "./live.ts";
import { DEFAULT_SIZE_E6 } from "./market.ts";

/*
 * What the data routes answer with. The REST routes and /api/mcp both call
 * these, each after reading its own kind of input, so the two cannot drift.
 */

const MIN_SIZE_E6 = 10_000_000n;
const MAX_SIZE_E6 = 500_000_000_000n;
const DEADLINE_SECONDS = 300;

/** Reads a USD size, or throws BAD_SIZE. */
export function parseUsdSize(text: string): bigint {
  const size = parseFixed(text, 6);
  if (size === null || size < MIN_SIZE_E6 || size > MAX_SIZE_E6) {
    throw new ApiError("BAD_SIZE", "usdSize must be a plain number from 10 to 500000, with at most 6 decimal places");
  }
  return size;
}

/** Symbols are matched without regard to case. */
function readSymbol(text: string): string {
  const symbol = text.trim().toUpperCase();
  if (!symbol) throw new ApiError("UNKNOWN_SYMBOL", "symbol is required");
  return symbol;
}

/** Lowest net spread first, unpriced last. */
function bySpread(a: { netSpreadBps: bigint | null }, b: { netSpreadBps: bigint | null }): number {
  if (a.netSpreadBps === null) return b.netSpreadBps === null ? 0 : 1;
  if (b.netSpreadBps === null) return -1;
  return a.netSpreadBps < b.netSpreadBps ? -1 : a.netSpreadBps > b.netSpreadBps ? 1 : 0;
}

/** Net figures for every tradable stock, or only for `symbols`. */
export async function spreads(ctx: ApiContext, input: { usdSizeE6: bigint; symbols: readonly string[] | null }) {
  const { quotes, failures, poolsScanned } = await liveSpreads(ctx, input.usdSizeE6, input.symbols && input.symbols.map(readSymbol));
  const sorted = [...quotes].sort((a, b) => bySpread(a.best, b.best));
  const gas = quotes.flatMap((q) => q.best.gasUsdE6 ?? []).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    usdSize: decimal(input.usdSizeE6, 6),
    stocksTracked: quotes.length + failures.length,
    poolsScanned,
    // The gas of one swap through a stock's best pool: the middle one of them all, not an average.
    medianSwapGasUsd: decimal(gas[(gas.length - 1) >> 1] ?? null, 6),
    profitableCount: quotes.filter((q) => q.verdict === "PROFITABLE").length,
    stocks: sorted.map((q) => ({
      symbol: q.stock.symbol,
      token: q.stock.address,
      uiMultiplier: decimal(q.uiMultiplierE18, 18),
      wallStPrice: decimal(q.wallSt.priceE18, 18),
      netPricePerShare: decimal(q.best.netPricePerShareE18, 18),
      netSpreadBps: q.best.netSpreadBps?.toString() ?? null,
      roundTripUsd: decimal(q.roundTrip?.roundTripUsdE6 ?? null, 6),
      bestPool: q.best.pool,
      bestFeeTier: q.best.fee,
      verdict: q.verdict,
    })),
    // Discovered, but no pool KizuiRouter can execute fills this size.
    unquoted: failures.map((f) => ({ symbol: f.stock.symbol, token: f.stock.address, reason: f.reason })),
  };
}

/** Every live pool of one stock at one exact size, best net price first. */
export async function routeQuote(
  ctx: ApiContext,
  input: { symbol: string; usdSizeE6: bigint; side: "buy" | "sell"; slippageBps: bigint },
) {
  const { usdSizeE6, side, slippageBps } = input;
  const symbol = readSymbol(input.symbol);
  const discovery = await liveStocks(ctx);
  // Deepest first, so a copy of a real symbol does not win.
  const stock = discovery.stocks.find((s) => s.symbol.toUpperCase() === symbol);
  if (!stock) throw new ApiError("UNKNOWN_SYMBOL", `${symbol} is not a tradable stock`);
  const wallSt = (await wallStreetFor(ctx, discovery.stocks)).quotes.get(stock.symbol)!;
  if (side === "sell" && wallSt.priceE18 === null) {
    throw new ApiError("EQUITY_UNAVAILABLE", `a sell is sized at the Wall Street price, and ${symbol} has none right now`);
  }
  // This answer uses one stock's price, so it carries that price's own time.
  ctx.meta.equitySession = wallSt.session;
  ctx.meta.equityAt = wallSt.priceE18 === null ? null : wallSt.timestampIso;

  const args = { client: ctx.client, discovery, stock: stock.address, usdSizeE6, wallSt };
  const quote = await (side === "buy" ? quoteBuy(args) : quoteSell(args)).catch((err: unknown) => {
    throw err instanceof QuoteUnavailableError ? new ApiError("BAD_SIZE", err.message) : err;
  });
  setChainMeta(ctx.meta, quote.provenance);

  const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
  const [inDecimals, outDecimals] =
    side === "buy" ? [discovery.usdg.decimals, stock.decimals] : [stock.decimals, discovery.usdg.decimals];

  const describe = (p: PoolBuyQuote | PoolSellQuote) => {
    const call = routerCall(side, stock.address, p, slippageBps, deadline);
    const quoted = p.amountOutRaw !== null && p.amountOutRaw > 0n;
    return {
      pool: p.pool,
      quoteToken: p.quoteAsset,
      feeTier: p.fee,
      routable: p.routable,
      netPricePerShare: decimal(p.netPricePerShareE18, 18),
      netSpreadBps: p.netSpreadBps?.toString() ?? null,
      amountIn: decimal(p.amountInRaw, inDecimals),
      quotedOutput: decimal(p.amountOutRaw, outDecimals),
      minAmountOut: quoted ? decimal(minAmountOut(p, slippageBps).minAmountOutRaw, outDecimals) : null,
      gasUnits: p.gasUnits?.toString() ?? null,
      gasUsd: decimal(p.gasUsdE6, 6),
      // Already inside quotedOutput and every net figure.
      priceImpactBps: p.priceImpactBps?.toString() ?? null,
      failure: p.failure,
      // Arguments in ABI order and raw units, ready to encode. null when KizuiRouter cannot execute the pool.
      routerCall: call && {
        signature: `${call.functionName}(address,uint24,uint256,uint256,uint256)`,
        args: call.args.map(String),
      },
    };
  };

  return {
    symbol: stock.symbol,
    token: stock.address,
    side,
    usdSize: decimal(usdSizeE6, 6),
    slippageBps: slippageBps.toString(),
    uiMultiplier: decimal(quote.uiMultiplierE18, 18),
    wallStPrice: decimal(wallSt.priceE18, 18),
    deadline: deadline.toString(),
    bestPool: quote.best.pool,
    // The verdict is about buying at a discount; a sell has none.
    ...("verdict" in quote
      ? { verdict: quote.verdict, roundTripUsd: decimal(quote.roundTrip?.roundTripUsdE6 ?? null, 6) }
      : { sharesIn: decimal(quote.sharesInE18, 18) }),
    pools: quote.pools.map(describe),
  };
}

/** What the snapshot worker stored for one stock. Nothing is read from the chain. */
export async function history(ctx: ApiContext, input: { symbol: string; days: number }) {
  const symbol = readSymbol(input.symbol);
  const stored = await getHistory(ctx.sql, symbol, input.days, DEFAULT_SIZE_E6);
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
    days: input.days,
    usdSize: decimal(DEFAULT_SIZE_E6, 6),
    summary: {
      // Read the others beside this one: none out of none says nothing.
      snapshots: summary.readings.toString(),
      profitableSnapshots: summary.profitable.toString(),
      bestNetSpreadBps: summary.bestNetSpreadBps?.toString() ?? null,
      longestProfitableRun: summary.longestProfitableRun.toString(),
      longestProfitableRunMinutes: summary.longestProfitableRunMinutes?.toString() ?? null,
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
}
