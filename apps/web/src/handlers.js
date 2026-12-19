import { minAmountOut, parseFixed, quoteBuy, quoteSell, QuoteUnavailableError, routerCall } from "@kizui/sdk";
import { ApiError, decimal, JsonText, setChainMeta, setSnapshotMeta } from "./api.js";
import { getHistory, getLatestSpreads, getNewestSnapshot } from "./db.js";
import { segmentOf, SNAPSHOT_INTERVAL_SECONDS, summarizeHistory } from "./history.js";
import { liveSpreads, liveStocks, wallStreetFor } from "./live.js";
import { DEFAULT_SIZE_E6, describeSpreads } from "./market.js";

/**
 * @import { MarketSession, Verdict } from "@kizui/sdk/types.js"
 * @import { PoolBuyQuote, PoolSellQuote } from "@kizui/sdk/quote.js"
 * @import { ApiContext } from "./api.js"
 * @import { SpreadsAnswer } from "./market.js"
 */

/*
 * What the data routes answer with. The REST routes and /api/mcp both call
 * these, each after reading its own kind of input, so the two cannot drift.
 */

const MIN_SIZE_E6 = 10_000_000n;
const MAX_SIZE_E6 = 500_000_000_000n;
const DEADLINE_SECONDS = 300;

/**
 * Reads a USD size, or throws BAD_SIZE.
 * @param {string} text
 * @returns {bigint}
 */
export function parseUsdSize(text) {
  const size = parseFixed(text, 6);
  if (size === null || size < MIN_SIZE_E6 || size > MAX_SIZE_E6) {
    throw new ApiError("BAD_SIZE", "usdSize must be a plain number from 10 to 500000, with at most 6 decimal places");
  }
  return size;
}

/**
 * Symbols are matched without regard to case.
 * @param {string} text
 * @returns {string}
 */
function readSymbol(text) {
  const symbol = text.trim().toUpperCase();
  if (!symbol) throw new ApiError("UNKNOWN_SYMBOL", "symbol is required");
  return symbol;
}

/** A snapshot is taken every five minutes. Once three are missing, the stored figures are too old to show as current. */
const MAX_STORED_AGE_MS = 15 * 60_000;

/**
 * Net figures for every stock at the default size, as the newest snapshot stored them. null when there is none recent enough.
 * @param {ApiContext} ctx
 * @returns {Promise<JsonText | null>}
 */
export async function storedSpreads(ctx) {
  const latest = await getLatestSpreads(ctx.sql);
  if (!latest || Date.now() - latest.taken_at.getTime() > MAX_STORED_AGE_MS) return null;
  setSnapshotMeta(ctx.meta, latest);
  return new JsonText(latest.data);
}

/**
 * Net figures for every tradable stock, or only for `symbols`. Every stock at the default size
 * comes from the newest snapshot; anything else is quoted now.
 * @param {ApiContext} ctx
 * @param {object} input
 * @param {bigint} input.usdSizeE6
 * @param {string[] | null} input.symbols
 * @returns {Promise<SpreadsAnswer>}
 */
export async function spreads(ctx, input) {
  if (input.symbols === null && input.usdSizeE6 === DEFAULT_SIZE_E6) {
    const stored = await storedSpreads(ctx);
    if (stored) return JSON.parse(stored.text);
  }
  const { poolsScanned, ...quotes } = await liveSpreads(ctx, input.usdSizeE6, input.symbols && input.symbols.map(readSymbol));
  return describeSpreads(quotes, input.usdSizeE6, poolsScanned);
}

/**
 * Every live pool of one stock at one exact size, best net price first.
 * @param {ApiContext} ctx
 * @param {object} input
 * @param {string} input.symbol
 * @param {bigint} input.usdSizeE6
 * @param {"buy" | "sell"} input.side
 * @param {bigint} input.slippageBps
 */
export async function routeQuote(ctx, input) {
  const { usdSizeE6, side, slippageBps } = input;
  const symbol = readSymbol(input.symbol);
  const discovery = await liveStocks(ctx, [symbol]);
  // Deepest first, so a copy of a real symbol does not win.
  const stock = discovery.stocks.find((s) => s.symbol.toUpperCase() === symbol);
  if (!stock) throw new ApiError("UNKNOWN_SYMBOL", `${symbol} is not a tradable stock`);
  const wallSt = (await wallStreetFor(ctx, discovery.stocks)).quotes.get(stock.symbol);
  if (side === "sell" && wallSt.priceE18 === null) {
    throw new ApiError("EQUITY_UNAVAILABLE", `a sell is sized at the Wall Street price, and ${symbol} has none right now`);
  }
  // This answer uses one stock's price, so it carries that price's own time.
  ctx.meta.equitySession = wallSt.session;
  ctx.meta.equityAt = wallSt.priceE18 === null ? null : wallSt.timestampIso;

  const args = { client: ctx.client, discovery, stock: stock.address, usdSizeE6, wallSt };
  const quote = await (side === "buy" ? quoteBuy(args) : quoteSell(args)).catch((err) => {
    throw err instanceof QuoteUnavailableError ? new ApiError("BAD_SIZE", err.message) : err;
  });
  setChainMeta(ctx.meta, quote.provenance);

  const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
  const [inDecimals, outDecimals] =
    side === "buy" ? [discovery.usdg.decimals, stock.decimals] : [stock.decimals, discovery.usdg.decimals];

  const describe = (p) => {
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

/**
 * @typedef {object} HistoryAnswer
 * @property {string} symbol
 * @property {string} token
 * @property {number} days
 * @property {string | null} usdSize
 * @property {{ snapshots:string, profitableSnapshots:string, bestNetSpreadBps:string | null, longestProfitableRun:string, longestProfitableRunMinutes:string | null }} summary
 * @property {Array<{ takenAt:string, blockNumber:string, equitySession:MarketSession, netSpreadBps:string | null, netPricePerShare:string | null, wallStPrice:string | null, verdict:Verdict }>} readings Five-minute readings, kept for seven days.
 * @property {Array<{ hourStart:string, snapshots:string, profitableSnapshots:string, minNetSpreadBps:string | null, maxNetSpreadBps:string | null, meanNetSpreadBps:string | null }>} hourly Older than that: one row an hour.
 */

const DAY_MS = 24 * 60 * 60_000;

/**
 * The JSON of a HistoryAnswer: what the snapshot worker stored for one stock. Nothing is read from the chain.
 * @param {ApiContext} ctx
 * @param {object} input
 * @param {string} input.symbol
 * @param {number} input.days
 * @returns {Promise<JsonText>}
 */
export async function storedHistory(ctx, input) {
  const symbol = readSymbol(input.symbol);
  // Whole snapshot intervals, so that requests close together are the same query and can share its answer.
  const step = SNAPSHOT_INTERVAL_SECONDS * 1000;
  const since = new Date(Math.floor(Date.now() / step) * step - input.days * DAY_MS);
  const stored = await getHistory(ctx.sql, symbol, since, DEFAULT_SIZE_E6);
  if (!stored) throw new ApiError("UNKNOWN_SYMBOL", `no history has been stored for ${symbol}`);

  const newest = await getNewestSnapshot(ctx.sql);
  if (newest) setSnapshotMeta(ctx.meta, newest);

  const summary = summarizeHistory(stored.stretches.map(segmentOf));
  const head = {
    symbol,
    token: stored.token_address,
    days: input.days,
    usdSize: decimal(DEFAULT_SIZE_E6, 6),
    summary: {
      snapshots: summary.readings.toString(),
      profitableSnapshots: summary.profitable.toString(),
      bestNetSpreadBps: summary.bestNetSpreadBps?.toString() ?? null,
      longestProfitableRun: summary.longestProfitableRun.toString(),
      longestProfitableRunMinutes: summary.longestProfitableRunMinutes?.toString() ?? null,
    },
  };
  return new JsonText(`${JSON.stringify(head).slice(0, -1)},"readings":${stored.readings},"hourly":${stored.hourly}}`);
}

/**
 * The same, unpacked.
 * @param {ApiContext} ctx
 * @param {object} input
 * @param {string} input.symbol
 * @param {number} input.days
 * @returns {Promise<HistoryAnswer>}
 */
export const history = async (ctx, input) =>
  JSON.parse((await storedHistory(ctx, input)).text);
