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
import { ApiError, apiRoute, decimal, setChainMeta } from "../../../src/api.ts";
import { liveStocks, wallStreetFor } from "../../../src/live.ts";

export const dynamic = "force-dynamic";

const MIN_SIZE_E6 = 10_000_000n;
const MAX_SIZE_E6 = 500_000_000_000n;
const DEFAULT_SLIPPAGE_BPS = 50n;
const MAX_SLIPPAGE_BPS = 5_000n;
const DEADLINE_SECONDS = 300;

export const GET = apiRoute(async (ctx) => {
  const symbol = (ctx.params.get("symbol") ?? "").trim().toUpperCase();
  if (!symbol) throw new ApiError("UNKNOWN_SYMBOL", "symbol is required");
  const usdSizeE6 = parseFixed(ctx.params.get("usdSize") ?? "", 6);
  if (usdSizeE6 === null || usdSizeE6 < MIN_SIZE_E6 || usdSizeE6 > MAX_SIZE_E6) {
    throw new ApiError("BAD_SIZE", "usdSize must be a plain number from 10 to 500000");
  }
  const side = ctx.params.get("side") ?? "buy";
  if (side !== "buy" && side !== "sell") throw new ApiError("BAD_PARAM", "side must be buy or sell");
  const slippageText = ctx.params.get("slippageBps");
  const slippageBps = slippageText === null ? DEFAULT_SLIPPAGE_BPS : parseFixed(slippageText, 0);
  if (slippageBps === null || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new ApiError("BAD_PARAM", "slippageBps must be a whole number from 0 to 5000");
  }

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
});
