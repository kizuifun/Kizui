import { apiRoute, decimal } from "../../../src/api.ts";
import { liveSpreads } from "../../../src/live.ts";
import { DEFAULT_SIZE_E6 } from "../../../src/market.ts";

export const dynamic = "force-dynamic";

/** Lowest net spread first, unpriced last. */
function bySpread(a: { netSpreadBps: bigint | null }, b: { netSpreadBps: bigint | null }): number {
  if (a.netSpreadBps === null) return b.netSpreadBps === null ? 0 : 1;
  if (b.netSpreadBps === null) return -1;
  return a.netSpreadBps < b.netSpreadBps ? -1 : a.netSpreadBps > b.netSpreadBps ? 1 : 0;
}

export const GET = apiRoute(async (ctx) => {
  const { quotes, failures } = await liveSpreads(ctx);
  const sorted = [...quotes].sort((a, b) => bySpread(a.best, b.best));
  return {
    usdSize: decimal(DEFAULT_SIZE_E6, 6),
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
});
