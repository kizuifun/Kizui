import { quoteBuys, type BuyQuotes, type DiscoveryResult, type KizuiClient, type WallStQuote } from "@kizui/sdk";
import { decimal } from "./decimal.ts";
import type { WallStreet } from "./equity/index.ts";

/** The size every stock is recorded at, and compared at unless another is asked for: 2500 USD, 1e6. */
export const DEFAULT_SIZE_E6 = 2_500_000_000n;

/**
 * Net figures for every discovered stock at one size, or only for `symbols`.
 *
 * A token's symbol is whatever its deployer typed. Where two tokens share one,
 * only the deepest is compared with the Wall Street price; the others are
 * unpriced, so a copy cannot show up as a discount on the real thing.
 */
export function quoteUniverse(
  client: KizuiClient,
  discovery: DiscoveryResult,
  wallStreet: WallStreet,
  usdSizeE6: bigint = DEFAULT_SIZE_E6,
  symbols: ReadonlySet<string> | null = null,
): Promise<BuyQuotes> {
  const taken = new Set<string>();
  const stocks = discovery.stocks.filter((s) => symbols === null || symbols.has(s.symbol));
  const items = stocks.map((s) => {
    const quote: WallStQuote = wallStreet.quotes.get(s.symbol)!;
    const wallSt = taken.has(s.symbol) ? { ...quote, priceE18: null } : quote;
    taken.add(s.symbol);
    return { stock: s.address, wallSt };
  });
  return quoteBuys({ client, discovery, items, usdSizeE6, compareWeth: false });
}

/** Lowest net spread first, unpriced last. */
function bySpread(a: { netSpreadBps: bigint | null }, b: { netSpreadBps: bigint | null }): number {
  if (a.netSpreadBps === null) return b.netSpreadBps === null ? 0 : 1;
  if (b.netSpreadBps === null) return -1;
  return a.netSpreadBps < b.netSpreadBps ? -1 : a.netSpreadBps > b.netSpreadBps ? 1 : 0;
}

/** What /api/spreads says about a set of quotes. The snapshot worker stores it, and a live answer is made the same way. */
export function describeSpreads({ quotes, failures }: Pick<BuyQuotes, "quotes" | "failures">, usdSizeE6: bigint, poolsScanned: number) {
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
export type SpreadsAnswer = ReturnType<typeof describeSpreads>;
