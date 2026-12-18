import { readStocks, type BuyQuotes, type DiscoveredStock, type DiscoveryResult } from "@kizui/sdk";
import { ApiError, setChainMeta, type ApiContext } from "./api.ts";
import { getUniverse } from "./db.ts";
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
type Fetched = { readonly asked: ReadonlySet<string>; readonly quotes: Map<string, EquityQuote> };
const keepPrices = remember<Fetched>(60_000);
const keepProbe = remember<Fetched>(60_000);
/** `poolsScanned` counts every pool of an ERC-8056 token that was read, including those too thin to trade. */
type Spreads = BuyQuotes & { readonly poolsScanned: number };
const keepSpreads = remember<{ quotes: Spreads; wallStreet: WallStreet }>(15_000);

/** The stocks that can be traded now, from the stored universe and live pool state. */
export function liveStocks({ sql, client }: ApiContext): Promise<DiscoveryResult> {
  return keepStocks(async () => {
    const universe = await getUniverse(sql);
    if (!universe) throw new ApiError("INTERNAL", "no stocks have been discovered yet");
    return readStocks(client, universe.pools);
  });
}

/**
 * A source that asks the provider at most once a minute. It keeps what the
 * provider sent, not what was made of it, so a price that goes stale while
 * kept is still caught by loadWallStreet.
 */
function kept(source: EquitySource, keep: ReturnType<typeof remember<Fetched>>): EquitySource {
  return {
    name: source.name,
    async fetchQuotes(symbols) {
      const load = async () => ({ asked: new Set(symbols), quotes: await source.fetchQuotes(symbols) });
      const fetched = await keep(load);
      // What was kept can predate a stock that has only just become tradable.
      return symbols.every((s) => fetched.asked.has(s)) ? fetched.quotes : (await load()).quotes;
    },
  };
}

function setEquityMeta({ meta }: ApiContext, w: WallStreet): void {
  meta.equitySource = w.source;
  meta.equitySession = w.session;
  meta.equityAt = w.equityAt;
}

/** Wall Street prices for every tradable stock, in one provider call. */
export async function wallStreetFor(ctx: ApiContext, stocks: readonly DiscoveredStock[]): Promise<WallStreet> {
  const symbols = [...new Set(stocks.map((s) => s.symbol))];
  const w = await loadWallStreet(kept(createEquitySource(), keepPrices), symbols);
  setEquityMeta(ctx, w);
  return w;
}

/** The market session, from one ticker that trades through all of them. */
export async function equitySession(ctx: ApiContext): Promise<WallStreet> {
  const w = await loadWallStreet(kept(createEquitySource(), keepProbe), ["SPY"]);
  setEquityMeta(ctx, w);
  return w;
}

/** Net figures for every tradable stock at one size, or only for `symbols`, in upper case. */
export async function liveSpreads(ctx: ApiContext, usdSizeE6: bigint, symbols: readonly string[] | null): Promise<Spreads> {
  const load = async () => {
    const discovery = await liveStocks(ctx);
    const known = new Map(discovery.stocks.map((s) => [s.symbol.toUpperCase(), s.symbol]));
    const unknown = symbols?.find((s) => !known.has(s));
    if (unknown !== undefined) throw new ApiError("UNKNOWN_SYMBOL", `${unknown.slice(0, 40)} is not a tradable stock`);
    const wallStreet = await wallStreetFor(ctx, discovery.stocks);
    const wanted = symbols && new Set(symbols.map((s) => known.get(s)!));
    const quotes = await quoteUniverse(ctx.client, discovery, wallStreet, usdSizeE6, wanted);
    return { wallStreet, quotes: { ...quotes, poolsScanned: discovery.pools.length } };
  };
  const { quotes, wallStreet } = await keepSpreads(load, JSON.stringify([String(usdSizeE6), symbols && [...new Set(symbols)].sort()]));
  setEquityMeta(ctx, wallStreet);
  setChainMeta(ctx.meta, quotes);
  return quotes;
}
