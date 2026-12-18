import { readNetworkStatus } from "@kizui/sdk";
import { apiRoute, decimal, setChainMeta } from "../../../src/api.ts";
import { getNewestSnapshot } from "../../../src/db.ts";
import { EquityUnavailableError } from "../../../src/equity/index.ts";
import { equitySession } from "../../../src/live.ts";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async (ctx) => {
  const network = await readNetworkStatus(ctx.client);
  setChainMeta(ctx.meta, network);
  const newest = await getNewestSnapshot(ctx.sql);

  // The equity provider being down is something to report here, not a failure.
  let equity: { available: boolean; session: string | null; error: string | null };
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
