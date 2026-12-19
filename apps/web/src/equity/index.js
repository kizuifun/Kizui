import { EquityUnavailableError } from "./types.js";
import { createYahooSource } from "./yahoo.js";

export { EquityUnavailableError, isTicker } from "./types.js";

/**
 * @import { MarketSession, WallStQuote } from "@kizui/sdk/types.js"
 * @import { EquitySource } from "./types.js"
 */

/** During the regular session a price older than this is not a price. */
export const MAX_REGULAR_AGE_MS = 15 * 60_000;

/**
 * The provider in use. The only place that names one.
 * @returns {EquitySource}
 */
export function createEquitySource() {
  return createYahooSource();
}

/**
 * @typedef {object} WallStreet
 * @property {string} source
 * @property {MarketSession} session
 * @property {string | null} equityAt The oldest price in use, or null when no symbol has a usable price.
 * @property {Map<string, WallStQuote>} quotes One entry per symbol asked for. priceE18 is null where there is no usable price.
 */

/**
 * Fetches prices and applies the rule for using them: a symbol that is
 * missing, or stale during the regular session, has no price, and the SDK
 * then reports it as UNPRICED. The old number is never used.
 * @param {EquitySource} source
 * @param {string[]} symbols
 * @param {number} [now]
 * @returns {Promise<WallStreet>}
 */
export async function loadWallStreet(source, symbols, now = Date.now()) {
  const fetched = await source.fetchQuotes(symbols);
  const session = [...fetched.values()][0]?.session;
  if (!session) throw new EquityUnavailableError(`${source.name} returned no prices`);

  const quotes = new Map();
  let oldest = null;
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
