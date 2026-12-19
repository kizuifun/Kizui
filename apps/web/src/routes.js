import { parseFixed } from "@kizui/sdk";
import { ApiError, apiRoute, decimal, setChainMeta } from "./api.js";
import { getNewestSnapshot, getPools } from "./db.js";
import { EquityUnavailableError } from "./equity/index.js";
import { parseUsdSize, routeQuote, spreads, storedHistory, storedSpreads } from "./handlers.js";
import { equitySession, liveNetwork } from "./live.js";
import { DEFAULT_SIZE_E6 } from "./market.js";
import { mcpManifest, mcpPost } from "./mcp.js";

/** @import { Bindings } from "./api.js" */

/** @typedef {(request:Request, bindings:Bindings) => Promise<Response>} Handler */

const DEFAULT_DAYS = "7";
const MAX_DAYS = 30n;
const DEFAULT_SLIPPAGE_BPS = 50n;
const MAX_SLIPPAGE_BPS = 5_000n;

const getSpreads = apiRoute(async (ctx) => (await storedSpreads(ctx)) ?? spreads(ctx, { usdSizeE6: DEFAULT_SIZE_E6, symbols: null }));

const getRouteQuote = apiRoute((ctx) => {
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

const getStoredHistory = apiRoute((ctx) => {
  const days = parseFixed(ctx.params.get("days") ?? DEFAULT_DAYS, 0);
  if (days === null || days < 1n || days > MAX_DAYS) throw new ApiError("BAD_PARAM", "days must be a whole number from 1 to 30");
  return storedHistory(ctx, { symbol: ctx.params.get("symbol") ?? "", days: Number(days) });
});

const getKnownPools = apiRoute(async (ctx) => {
  const pools = await getPools(ctx.sql);
  return {
    count: pools.length,
    pools: pools.map((p) => ({
      pool: p.pool_address,
      token: p.token_address,
      quoteToken: p.quote_token,
      feeTier: p.fee_tier,
      // null when the pool had no usable liquidity the last time it was read.
      liquidityUsd: decimal(p.liquidity_micro, 6),
      firstSeen: p.first_seen.toISOString(),
      lastSeen: p.last_seen.toISOString(),
      lastSeenAgeSeconds: p.last_seen_age_seconds.toString(),
    })),
  };
});

const getChainStatus = apiRoute(async (ctx) => {
  const network = await liveNetwork(ctx);
  setChainMeta(ctx.meta, network);
  const newest = await getNewestSnapshot(ctx.sql);

  // The equity provider being down is something to report here, not a failure.
  let equity;
  try {
    equity = { available: true, session: (await equitySession(ctx)).session, error: null };
  } catch (err) {
    if (!(err instanceof EquityUnavailableError)) throw err;
    equity = { available: false, session: null, error: "EQUITY_UNAVAILABLE" };
  }

  return {
    blockNumber: network.blockNumber.toString(),
    rpc: ctx.meta.rpc,
    gasPriceWei: network.gasPriceWei.toString(),
    ethUsd: decimal(network.ethUsdE18, 18),
    equity,
    // null until the snapshot worker has stored one.
    newestSnapshot: newest && {
      takenAt: newest.taken_at.toISOString(),
      ageSeconds: newest.age_seconds.toString(),
      blockNumber: newest.block_number.toString(),
    },
  };
});

/**
 * Every API route, by path and method.
 * @type {Record<string, Record<string, Handler>>}
 */
export const ROUTES = {
  "/api/chain-status": { GET: getChainStatus },
  "/api/history": { GET: getStoredHistory },
  "/api/mcp": { GET: mcpManifest, POST: mcpPost },
  "/api/pools": { GET: getKnownPools },
  "/api/route-quote": { GET: getRouteQuote },
  "/api/spreads": { GET: getSpreads },
};
