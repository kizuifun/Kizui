import { readNetworkStatus, readStocks, type BuyQuotes, type DiscoveredStock, type DiscoveryResult, type NetworkStatus } from "@kizui/sdk";
import { ApiError, setChainMeta, type ApiContext } from "./api.ts";
import { getPoolsOf, getUniverse } from "./db.ts";
import { createEquitySource, loadWallStreet, type EquityQuote, type EquitySource, type WallStreet } from "./equity/index.ts";
import { quoteUniverse } from "./market.ts";

/**
 * Keeps a finished value for a few seconds so a burst of requests does not
 * repeat the same chain reads. Only finished values are shared: in a Worker one
 * request must not wait on another request's promise.
 */
function remember<T>(ttlMs: number): (load: () => Promise<T>, key?: string) => Promise<T> {
  const kept = new Map<string, { readonly value: T; readonly until: number }>();
  return async (load, key = "") => {
    for (const [k, v] of kept) if (v.until <= Date.now()) kept.delete(k);
    const hit = kept.get(key);
    if (hit) return hit.value;
    const value = await load();
    kept.set(key, { value, until: Date.now() + ttlMs });
    return value;
  };
}

const keepStocks = remember<DiscoveryResult>(30_000);
const keepPrices = remember<Map<string, EquityQuote>>(60_000);
/** Every page asks for it, and ten seconds make no difference to gas or to the price of ETH. */
const keepNetwork = remember<NetworkStatus>(10_000);
/** `poolsScanned` counts every pool of an ERC-8056 token that was read, including those too thin to trade. */
type Spreads = BuyQuotes & { readonly poolsScanned: number };
const keepSpreads = remember<{ quotes: Spreads; wallStreet: WallStreet }>(15_000);

export const liveNetwork = ({ client }: ApiContext): Promise<NetworkStatus> => keepNetwork(() => readNetworkStatus(client));

const keyOf = (symbols: readonly string[] | null) => JSON.stringify(symbols && [...new Set(symbols)].sort());

/**
 * The stocks that can be traded now, from the stored universe and live pool state. With
 * `symbols`, in upper case, only the pools of those are read, which is far less work.
 */
export function liveStocks({ sql, client }: ApiContext, symbols: readonly string[] | null): Promise<DiscoveryResult> {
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
 */
function kept(source: EquitySource): EquitySource {
  return { name: source.name, fetchQuotes: (symbols) => keepPrices(() => source.fetchQuotes(symbols), keyOf(symbols)) };
}

function setEquityMeta({ meta }: ApiContext, w: WallStreet): void {
  meta.equitySource = w.source;
  meta.equitySession = w.session;
  meta.equityAt = w.equityAt;
}

/** Wall Street prices for these stocks. */
export async function wallStreetFor(ctx: ApiContext, stocks: readonly DiscoveredStock[]): Promise<WallStreet> {
  const symbols = [...new Set(stocks.map((s) => s.symbol))];
  const w = await loadWallStreet(kept(createEquitySource()), symbols);
  setEquityMeta(ctx, w);
  return w;
}

/** The market session, from one ticker that trades through all of them. */
export async function equitySession(ctx: ApiContext): Promise<WallStreet> {
  const w = await loadWallStreet(kept(createEquitySource()), ["SPY"]);
  setEquityMeta(ctx, w);
  return w;
}

/** Net figures for every tradable stock at one size, or only for `symbols`, in upper case. */
export async function liveSpreads(ctx: ApiContext, usdSizeE6: bigint, symbols: readonly string[] | null): Promise<Spreads> {
  const load = async () => {
    const discovery = await liveStocks(ctx, symbols);
    const known = new Map(discovery.stocks.map((s) => [s.symbol.toUpperCase(), s.symbol]));
    const unknown = symbols?.find((s) => !known.has(s));
    if (unknown !== undefined) throw new ApiError("UNKNOWN_SYMBOL", `${unknown.slice(0, 40)} is not a tradable stock`);
    const wallStreet = await wallStreetFor(ctx, discovery.stocks);
    const wanted = symbols && new Set(symbols.map((s) => known.get(s)!));
    const quotes = await quoteUniverse(ctx.client, discovery, wallStreet, usdSizeE6, wanted);
    return { wallStreet, quotes: { ...quotes, poolsScanned: discovery.pools.length } };
  };
  const { quotes, wallStreet } = await keepSpreads(load, `${usdSizeE6} ${keyOf(symbols)}`);
  setEquityMeta(ctx, wallStreet);
  setChainMeta(ctx.meta, quotes);
  return quotes;
}
