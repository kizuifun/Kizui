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
function remember<T>(ttlMs: number): (load: () => Promise<T>) => Promise<T> {
  let kept: { readonly value: T; readonly until: number } | null = null;
  return async (load) => {
    if (kept && kept.until > Date.now()) return kept.value;
    const value = await load();
    kept = { value, until: Date.now() + ttlMs };
    return value;
  };
}

const keepStocks = remember<DiscoveryResult>(30_000);
type Fetched = { readonly asked: ReadonlySet<string>; readonly quotes: Map<string, EquityQuote> };
const keepPrices = remember<Fetched>(60_000);
const keepProbe = remember<Fetched>(60_000);
const keepSpreads = remember<{ quotes: BuyQuotes; wallStreet: WallStreet }>(15_000);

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

/** Net figures for every tradable stock at the default size. */
export async function liveSpreads(ctx: ApiContext): Promise<BuyQuotes> {
  const { quotes, wallStreet } = await keepSpreads(async () => {
    const discovery = await liveStocks(ctx);
    const wallStreet = await wallStreetFor(ctx, discovery.stocks);
    return { wallStreet, quotes: await quoteUniverse(ctx.client, discovery, wallStreet) };
  });
  setEquityMeta(ctx, wallStreet);
  setChainMeta(ctx.meta, quotes);
  return quotes;
}
