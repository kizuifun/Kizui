import { quoteBuys } from "@kizui/sdk";
import { decimal } from "./decimal.js";

/**
 * @import { BuyQuotes } from "@kizui/sdk/quote.js"
 * @import { DiscoveryResult, WallStQuote } from "@kizui/sdk/types.js"
 * @import { KizuiClient } from "@kizui/sdk/client.js"
 * @import { WallStreet } from "./equity/index.js"
 */

/** The size every stock is recorded at, and compared at unless another is asked for: 2500 USD, 1e6. */
export const DEFAULT_SIZE_E6 = 2_500_000_000n;

/**
 * Net figures for every discovered stock at one size, or only for `symbols`.
 *
 * A token's symbol is whatever its deployer typed. Where two tokens share one,
 * only the deepest is compared with the Wall Street price; the others are
 * unpriced, so a copy cannot show up as a discount on the real thing.
 * @param {KizuiClient} client
 * @param {DiscoveryResult} discovery
 * @param {WallStreet} wallStreet
 * @param {bigint} [usdSizeE6]
 * @param {Set<string> | null} [symbols]
 * @returns {Promise<BuyQuotes>}
 */
export function quoteUniverse(client, discovery, wallStreet, usdSizeE6 = DEFAULT_SIZE_E6, symbols = null) {
  const taken = new Set();
  const stocks = discovery.stocks.filter((s) => symbols === null || symbols.has(s.symbol));
  const items = stocks.map((s) => {
    const quote = wallStreet.quotes.get(s.symbol);
    const wallSt = taken.has(s.symbol) ? { ...quote, priceE18: null } : quote;
    taken.add(s.symbol);
    return { stock: s.address, wallSt };
  });
  return quoteBuys({ client, discovery, items, usdSizeE6, compareWeth: false });
}

/**
 * Lowest net spread first, unpriced last.
 * @param {object} a
 * @param {bigint | null} a.netSpreadBps
 * @param {object} b
 * @param {bigint | null} b.netSpreadBps
 * @returns {number}
 */
function bySpread(a, b) {
  if (a.netSpreadBps === null) return b.netSpreadBps === null ? 0 : 1;
  if (b.netSpreadBps === null) return -1;
  return a.netSpreadBps < b.netSpreadBps ? -1 : a.netSpreadBps > b.netSpreadBps ? 1 : 0;
}

/**
 * What /api/spreads says about a set of quotes. The snapshot worker stores it, and a live answer is made the same way.
 * @param {Pick<BuyQuotes, "quotes" | "failures">} options
 * @param {bigint} usdSizeE6
 * @param {number} poolsScanned
 */
export function describeSpreads({ quotes, failures }, usdSizeE6, poolsScanned) {
  const sorted = [...quotes].sort((a, b) => bySpread(a.best, b.best));
  const gas = quotes.flatMap((q) => q.best.gasUsdE6 ?? []).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    usdSize: decimal(usdSizeE6, 6),
    stocksTracked: quotes.length + failures.length,
    // Every pool of an ERC-8056 token that was read, including those too thin to trade.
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
/** @typedef {ReturnType<typeof describeSpreads>} SpreadsAnswer */
