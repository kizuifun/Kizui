// Fills the pools table. The first run searches the factory's whole history and
// takes about ten minutes on the public RPC; later runs only look at new blocks,
// which the snapshot worker also does by itself.
// Reads DATABASE_URL, and RPC_URLS if set. Run with: npm run discover
import { createKizuiClient, discoverStocks } from "@kizui/sdk";
import { getUniverse, openDb, saveUniverse } from "../apps/web/src/db.ts";
import { describeError, parseRpcUrls } from "../apps/web/src/rpc.ts";

// The public RPC can refuse a busy caller for minutes at a time.
const PAUSES_MS = [2, 5, 10, 30, 60, 60, 60, 60, 60, 60].map((seconds) => seconds * 1000);

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = createKizuiClient({ rpcUrls: parseRpcUrls(process.env.RPC_URLS), transientPausesMs: PAUSES_MS });

  // Not held open during the search: a serverless database drops idle connections.
  const withDb = async (fn) => {
    const sql = openDb({ connectionString: url });
    try {
      return await fn(sql);
    } finally {
      await sql.end({ timeout: 5 });
    }
  };

  const since = await withDb(getUniverse);
  console.log(since ? `searching from block ${since.scannedTo + 1n}` : "first run: searching the whole chain, this takes minutes");
  const found = await discoverStocks(client, { ttlMs: 0, ...(since ? { since } : {}) });
  await withDb((sql) => saveUniverse(sql, found.pools, found.scannedTo));
  console.log(`${found.pools.length} pools of ${found.stats.erc8056Tokens} tokens, ${found.stocks.length} stocks tradable, searched to block ${found.scannedTo}`);
}

main().catch((err) => {
  console.error(`discover: ${describeError(err)}`);
  process.exitCode = 1;
});
