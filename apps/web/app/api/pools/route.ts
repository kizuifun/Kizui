import { apiRoute, decimal } from "../../../src/api.ts";
import { getPools } from "../../../src/db.ts";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async (ctx) => {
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
