import { discoverStocks, isRpcRefusal, readStocks } from "@kizui/sdk";
import { getUniverse, saveSnapshot } from "../../web/src/db.js";
import { loadWallStreet } from "../../web/src/equity/index.js";
import { DEFAULT_SIZE_E6, describeSpreads, quoteUniverse } from "../../web/src/market.js";
import { describeError, rpcLabel } from "../../web/src/rpc.js";

/**
 * @import { KizuiClient } from "@kizui/sdk/client.js"
 * @import { KnownPool } from "@kizui/sdk/types.js"
 * @import { ScannedDiscovery } from "@kizui/sdk/discovery.js"
 * @import { StockBuyQuote } from "@kizui/sdk/quote.js"
 * @import { Db, NewQuote, SkippedQuote } from "../../web/src/db.js"
 * @import { EquitySource } from "../../web/src/equity/index.js"
 */

/**
 * @param {StockBuyQuote} q
 * @returns {NewQuote}
 */
function toRow(q) {
  return {
    symbol: q.stock.symbol,
    token_address: q.stock.address,
    ui_multiplier: q.uiMultiplierE18,
    wall_st_e18: q.wallSt.priceE18,
    best_pool: q.best.pool,
    best_fee_tier: q.best.fee,
    net_price_e18: q.best.netPricePerShareE18,
    net_spread_bps: q.best.netSpreadBps,
    round_trip_micro: q.roundTrip?.roundTripUsdE6 ?? null,
    verdict: q.verdict,
    quote_size_micro: q.usdSizeE6,
  };
}

/**
 * @typedef {object} SnapshotResult
 * @property {bigint | null} id
 * @property {bigint} blockNumber
 * @property {number} stored
 * @property {number} profitable
 * @property {SkippedQuote[]} skipped Discovered stocks with no row in this snapshot, and why.
 * @property {string | null} searchRefused Why the RPC would not search for new pools; null when it did.
 */

/**
 * @typedef {object} Universe
 * @property {KnownPool[]} pools
 * @property {bigint} scannedTo
 */

/**
 * The tradable stocks, with any pool created since the last search. Some RPC
 * plans serve everything but that search. The known pools are then read alone,
 * and scannedTo stays where it was so a later search misses nothing.
 * @param {KizuiClient} client
 * @param {Universe} since
 * @returns {Promise<{ discovery:ScannedDiscovery, refused:string | null }>}
 */
async function findStocks(client, since) {
  try {
    return { discovery: await discoverStocks(client, { ttlMs: 0, since }), refused: null };
  } catch (err) {
    if (!isRpcRefusal(err)) throw err;
    return { discovery: { ...(await readStocks(client, since.pools)), scannedTo: since.scannedTo }, refused: describeError(err) };
  }
}

/**
 * Takes one snapshot. Every read comes first and the single write last, so
 * any failure on the way leaves the database exactly as it was.
 * @param {Db} sql
 * @param {KizuiClient} client
 * @param {EquitySource} source
 * @returns {Promise<SnapshotResult>}
 */
export async function takeSnapshot(sql, client, source) {
  const since = await getUniverse(sql);
  if (!since) throw new Error("no stocks have been discovered yet: run npm run discover once");

  const { discovery, refused } = await findStocks(client, since);
  const wallStreet = await loadWallStreet(source, [...new Set(discovery.stocks.map((s) => s.symbol))]);
  if (wallStreet.equityAt === null) throw new Error(`${source.name} has no usable price for any stock`);
  const result = await quoteUniverse(client, discovery, wallStreet);

  const saved = await saveSnapshot(sql, {
    snapshot: {
      block_number: result.blockNumber,
      rpc_url: rpcLabel([...discovery.rpcUrls, ...result.rpcUrls]),
      equity_source: wallStreet.source,
      equity_session: wallStreet.session,
      equity_at: new Date(wallStreet.equityAt),
      eth_usd_e18: result.ethUsdE18,
      gas_price_wei: result.gasPriceWei,
    },
    quotes: result.quotes.map(toRow),
    pools: discovery.pools,
    scannedTo: discovery.scannedTo,
    spreads: describeSpreads(result, DEFAULT_SIZE_E6, discovery.pools.length),
  });
  return {
    id: saved.id,
    blockNumber: result.blockNumber,
    stored: saved.stored,
    profitable: result.quotes.filter((q) => q.verdict === "PROFITABLE").length,
    skipped: [
      ...saved.skipped,
      ...result.failures.map((f) => ({ symbol: f.stock.symbol, token_address: f.stock.address, reason: f.reason })),
    ],
    searchRefused: refused,
  };
}
