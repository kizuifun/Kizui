import { readNetworkStatus, readStocks } from "@kizui/sdk";
import { ApiError, setChainMeta } from "./api.js";
import { getPoolsOf, getUniverse } from "./db.js";
import { createEquitySource, loadWallStreet } from "./equity/index.js";
import { quoteUniverse } from "./market.js";

/**
 * @import { BuyQuotes } from "@kizui/sdk/quote.js"
 * @import { DiscoveredStock, DiscoveryResult, NetworkStatus } from "@kizui/sdk/types.js"
 * @import { ApiContext } from "./api.js"
 * @import { EquityQuote, EquitySource, WallStreet } from "./equity/index.js"
 */

/**
 * Keeps a finished value for a few seconds so a burst of requests does not
 * repeat the same chain reads. Only finished values are shared: in a Worker one
 * request must not wait on another request's promise.
 * @template T
 * @param {number} ttlMs
 * @returns {(load:() => Promise<T>, key?:string) => Promise<T>}
 */
function remember(ttlMs) {
  const kept = new Map();
  return async (load, key = "") => {
    for (const [k, v] of kept) if (v.until <= Date.now()) kept.delete(k);
    const hit = kept.get(key);
    if (hit) return hit.value;
    const value = await load();
    kept.set(key, { value, until: Date.now() + ttlMs });
    return value;
  };
}

const keepStocks = remember(30_000);
const keepPrices = remember(60_000);
/** Every page asks for it, and ten seconds make no difference to gas or to the price of ETH. */
const keepNetwork = remember(10_000);
/**
 * `poolsScanned` counts every pool of an ERC-8056 token that was read, including those too thin to
 * trade.
 * @typedef {BuyQuotes & { poolsScanned:number }} Spreads
 */
const keepSpreads = remember(15_000);

/**
 * @param {ApiContext} ctx
 * @returns {Promise<NetworkStatus>}
 */
export const liveNetwork = ({ client }) => keepNetwork(() => readNetworkStatus(client));

/** @param {string[] | null} symbols */
const keyOf = (symbols) => JSON.stringify(symbols && [...new Set(symbols)].sort());

/**
 * The stocks that can be traded now, from the stored universe and live pool state. With
 * `symbols`, in upper case, only the pools of those are read, which is far less work.
 * @param {ApiContext} ctx
 * @param {string[] | null} symbols
 * @returns {Promise<DiscoveryResult>}
 */
export function liveStocks({ sql, client }, symbols) {
  return keepStocks(async () => {
    const some = symbols && (await getPoolsOf(sql, symbols));
    if (some) return readStocks(client, some);
    const universe = await getUniverse(sql);
    if (!universe) throw new ApiError("INTERNAL", "no stocks have been discovered yet");
    return readStocks(client, universe.pools);
  }, keyOf(symbols));
}

/**
 * A source that asks the provider for the same symbols at most once a minute. It keeps what the
 * provider sent, not what was made of it, so a price that goes stale while
 * kept is still caught by loadWallStreet.
 * @param {EquitySource} source
 * @returns {EquitySource}
 */
function kept(source) {
  return { name: source.name, fetchQuotes: (symbols) => keepPrices(() => source.fetchQuotes(symbols), keyOf(symbols)) };
}

/**
 * @param {ApiContext} ctx
 * @param {WallStreet} w
 */
function setEquityMeta({ meta }, w) {
  meta.equitySource = w.source;
  meta.equitySession = w.session;
  meta.equityAt = w.equityAt;
}

/**
 * Wall Street prices for these stocks.
 * @param {ApiContext} ctx
 * @param {DiscoveredStock[]} stocks
 * @returns {Promise<WallStreet>}
 */
export async function wallStreetFor(ctx, stocks) {
  const symbols = [...new Set(stocks.map((s) => s.symbol))];
  const w = await loadWallStreet(kept(createEquitySource()), symbols);
  setEquityMeta(ctx, w);
  return w;
}

/**
 * The market session, from one ticker that trades through all of them.
 * @param {ApiContext} ctx
 * @returns {Promise<WallStreet>}
 */
export async function equitySession(ctx) {
  const w = await loadWallStreet(kept(createEquitySource()), ["SPY"]);
  setEquityMeta(ctx, w);
  return w;
}

/**
 * Net figures for every tradable stock at one size, or only for `symbols`, in upper case.
 * @param {ApiContext} ctx
 * @param {bigint} usdSizeE6
 * @param {string[] | null} symbols
 * @returns {Promise<Spreads>}
 */
export async function liveSpreads(ctx, usdSizeE6, symbols) {
  const load = async () => {
    const discovery = await liveStocks(ctx, symbols);
    const known = new Map(discovery.stocks.map((s) => [s.symbol.toUpperCase(), s.symbol]));
    const unknown = symbols?.find((s) => !known.has(s));
    if (unknown !== undefined) throw new ApiError("UNKNOWN_SYMBOL", `${unknown.slice(0, 40)} is not a tradable stock`);
    const wallStreet = await wallStreetFor(ctx, discovery.stocks);
    const wanted = symbols && new Set(symbols.map((s) => known.get(s)));
    const quotes = await quoteUniverse(ctx.client, discovery, wallStreet, usdSizeE6, wanted);
    return { wallStreet, quotes: { ...quotes, poolsScanned: discovery.pools.length } };
  };
  const { quotes, wallStreet } = await keepSpreads(load, `${usdSizeE6} ${keyOf(symbols)}`);
  setEquityMeta(ctx, wallStreet);
  setChainMeta(ctx.meta, quotes);
  return quotes;
}
