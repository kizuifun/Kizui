import { parseFixed } from "@kizui/sdk";
import { ApiError, apiRoute } from "../../../src/api.ts";
import { parseUsdSize, routeQuote } from "../../../src/handlers.ts";

export const dynamic = "force-dynamic";

const DEFAULT_SLIPPAGE_BPS = 50n;
const MAX_SLIPPAGE_BPS = 5_000n;

export const GET = apiRoute((ctx) => {
  const usdSizeE6 = parseUsdSize(ctx.params.get("usdSize") ?? "");
  const side = ctx.params.get("side") ?? "buy";
  if (side !== "buy" && side !== "sell") throw new ApiError("BAD_PARAM", "side must be buy or sell");
  const slippageText = ctx.params.get("slippageBps");
  const slippageBps = slippageText === null ? DEFAULT_SLIPPAGE_BPS : parseFixed(slippageText, 0);
  if (slippageBps === null || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new ApiError("BAD_PARAM", "slippageBps must be a whole number from 0 to 5000");
  }
  return routeQuote(ctx, { symbol: ctx.params.get("symbol") ?? "", usdSizeE6, side, slippageBps });
});
