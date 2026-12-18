import type { MarketSession, WallStQuote } from "@kizui/sdk";
import { EquityUnavailableError, type EquitySource } from "./types.ts";
import { createYahooSource } from "./yahoo.ts";

export { EquityUnavailableError, isTicker, type EquityQuote, type EquitySource } from "./types.ts";

/** During the regular session a price older than this is not a price. */
export const MAX_REGULAR_AGE_MS = 15 * 60_000;

/** The provider in use. The only place that names one. */
export function createEquitySource(): EquitySource {
  return createYahooSource();
}

export interface WallStreet {
  readonly source: string;
  readonly session: MarketSession;
  /** The oldest price in use, or null when no symbol has a usable price. */
  readonly equityAt: string | null;
  /** One entry per symbol asked for. priceE18 is null where there is no usable price. */
  readonly quotes: ReadonlyMap<string, WallStQuote>;
}

/**
 * Fetches prices and applies the rule for using them: a symbol that is
 * missing, or stale during the regular session, has no price, and the SDK
 * then reports it as UNPRICED. The old number is never used.
 */
export async function loadWallStreet(source: EquitySource, symbols: readonly string[], now = Date.now()): Promise<WallStreet> {
  const fetched = await source.fetchQuotes(symbols);
  const session = [...fetched.values()][0]?.session;
  if (!session) throw new EquityUnavailableError(`${source.name} returned no prices`);

  const quotes = new Map<string, WallStQuote>();
  let oldest: string | null = null;
  for (const symbol of symbols) {
    const q = fetched.get(symbol);
    if (!q) {
      // No price was observed, so the time is when it was asked for.
      quotes.set(symbol, { priceE18: null, timestampIso: new Date(now).toISOString(), session, source: source.name });
      continue;
    }
    const stale = q.session === "REGULAR" && now - Date.parse(q.timestampIso) > MAX_REGULAR_AGE_MS;
    quotes.set(symbol, { priceE18: stale ? null : q.priceE18, timestampIso: q.timestampIso, session: q.session, source: source.name });
    if (!stale && (oldest === null || q.timestampIso < oldest)) oldest = q.timestampIso;
  }
  return { source: source.name, session, equityAt: oldest, quotes };
}
