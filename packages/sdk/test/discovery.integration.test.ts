import { describe, expect, it } from "vitest";
import { createKizuiClient } from "../src/client.js";
import { discoverStocks } from "../src/discovery.js";

declare const process: { env: Record<string, string | undefined> };

/**
 * Live discovery against the chain. Skipped unless KIZUI_LIVE_RPC is set:
 *   KIZUI_LIVE_RPC=1                       use the chain's public RPC
 *   KIZUI_LIVE_RPC=https://a,https://b     use these RPC URLs, in order
 * A cold scan reads every USDG and WETH pool on the factory and takes minutes.
 */
const live = process.env.KIZUI_LIVE_RPC;

describe.skipIf(!live)("discovery against the live RPC", () => {
  it("finds at least one ERC-8056 stock with a live pool", { timeout: 30 * 60_000 }, async () => {
    const rpcUrls = live && live !== "1" ? live.split(",").map((u) => u.trim()) : undefined;
    const client = createKizuiClient(rpcUrls ? { rpcUrls } : {});
    const result = await discoverStocks(client, { ttlMs: 0 });

    expect(result.blockNumber > 0n).toBe(true);
    expect(result.rpcUrls.length).toBeGreaterThan(0);
    expect(result.stocks.length).toBeGreaterThan(0);
    for (const stock of result.stocks) {
      expect(stock.pools.length).toBeGreaterThan(0);
      for (const pool of stock.pools) expect(pool.liquidityUsdE6 >= result.minLiquidityUsdE6).toBe(true);
    }
  });
});
