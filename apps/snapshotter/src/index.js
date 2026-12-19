import { createKizuiClient } from "@kizui/sdk";
import { openDb, rollupStockQuotes } from "../../web/src/db.js";
import { createEquitySource } from "../../web/src/equity/index.js";
import { describeError, parseRpcUrls } from "../../web/src/rpc.js";
import { takeSnapshot } from "./snapshot.js";

/**
 * @typedef {object} Env
 * @property {{ connectionString:string }} DB
 * @property {string} [RPC_URLS]
 */

export default {
  /** Every five minutes. A failure is logged and nothing is written: a missing snapshot is honest. */
  async scheduled(controller, env) {
    const sql = openDb(env.DB);
    try {
      const client = createKizuiClient({ rpcUrls: parseRpcUrls(env.RPC_URLS) });
      const taken = await takeSnapshot(sql, client, createEquitySource());
      console.log(
        taken.id === null
          ? `nothing stored: no stock had a net figure at block ${taken.blockNumber}`
          : `snapshot ${taken.id} at block ${taken.blockNumber}: ${taken.stored} stocks, ${taken.profitable} PROFITABLE`,
      );
      if (taken.searchRefused !== null) console.warn(`new pools not searched for, run npm run discover: ${taken.searchRefused}`);
      for (const s of taken.skipped) console.log(`no row for ${s.symbol} (${s.token_address}): ${s.reason}`);

      // The first run of each hour also collapses readings older than seven days.
      if (new Date(controller.scheduledTime).getUTCMinutes() < 5) {
        const { collapsed, hours } = await rollupStockQuotes(sql);
        console.log(`rollup: ${collapsed} readings into ${hours} hourly rows`);
      }
    } catch (err) {
      console.error(`snapshot failed, nothing written: ${describeError(err)}`);
    } finally {
      await sql.end({ timeout: 5 });
    }
  },

  /** Not an endpoint. */
  async fetch() {
    return new Response("Not found", { status: 404 });
  },
};
