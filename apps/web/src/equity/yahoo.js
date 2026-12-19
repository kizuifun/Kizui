import { parseFixed } from "@kizui/sdk";
import { EquityUnavailableError, isTicker } from "./types.js";

/**
 * @import { MarketSession } from "@kizui/sdk/types.js"
 * @import { EquityQuote, EquitySource } from "./types.js"
 */

const ENDPOINT = "https://query1.finance.yahoo.com/v7/finance/spark";
const TIMEOUT_MS = 8_000;
/** The endpoint refuses more. */
const SYMBOLS_PER_REQUEST = 20;

/** @param {string} symbol */
const toYahoo = (symbol) => symbol.replace(".", "-");

/**
 * Yahoo Finance's last regular-session price. Needs no key; refuses requests that do not name a client.
 * @returns {EquitySource}
 */
export function createYahooSource() {
  return {
    name: "yahoo",
    async fetchQuotes(symbols) {
      const bySent = new Map(symbols.filter(isTicker).map((s) => [toYahoo(s), s]));
      const sent = [...bySent.keys()];
      const batches = [];
      for (let i = 0; i < sent.length; i += SYMBOLS_PER_REQUEST) batches.push(sent.slice(i, i + SYMBOLS_PER_REQUEST));

      const quotes = new Map();
      for (const batch of await Promise.all(batches.map(fetchBatch))) {
        for (const [ticker, quote] of batch) {
          const symbol = bySent.get(ticker);
          if (symbol) quotes.set(symbol, quote);
        }
      }
      return quotes;
    },
  };
}

/**
 * @param {string[]} tickers
 * @returns {Promise<Map<string, EquityQuote>>}
 */
async function fetchBatch(tickers) {
  const query = new URLSearchParams({ symbols: tickers.join(","), range: "1d", interval: "1d" });
  let res;
  let text;
  try {
    res = await fetch(`${ENDPOINT}?${query}`, {
      headers: { accept: "application/json", "user-agent": "stock-price-client/1.0" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
  } catch (err) {
    throw new EquityUnavailableError("yahoo could not be reached", { cause: err });
  }
  // How it says that it knows none of the symbols asked for.
  if (res.status === 404 && text.includes("No data found for spark symbols")) return new Map();
  if (!res.ok) throw new EquityUnavailableError(`yahoo answered HTTP ${res.status}`);
  return parseYahoo(text, res.headers.get("date"));
}

/**
 * The reviver's third argument carries a number exactly as it was written. Not yet in the
 * TypeScript library.
 * @typedef {(key:string, value:unknown, context?:{ source?:string }) => unknown} SourceReviver
 */
const parseJson = JSON.parse;

/**
 * @typedef {object} Period
 * @property {number} start
 * @property {number} end
 */

/**
 * @typedef {object} Meta
 * @property {unknown} [symbol]
 * @property {unknown} [currency]
 * @property {unknown} [instrumentType]
 * @property {unknown} [regularMarketPrice]
 * @property {unknown} [regularMarketTime]
 * @property {{ pre?:Period, regular?:Period, post?:Period }} [currentTradingPeriod]
 */

/**
 * The session at `at` (unix seconds) by the trading hours Yahoo sends with each
 * price, which already account for holidays and early closes. null when they
 * are missing.
 * @param {number} at
 * @param {Meta["currentTradingPeriod"]} hours
 * @returns {MarketSession | null}
 */
function sessionAt(at, hours) {
  if (!hours?.pre || !hours.regular || !hours.post) return null;
  const within = (p) => at >= p.start && at < p.end;
  if (within(hours.regular)) return "REGULAR";
  if (within(hours.pre)) return "PRE_MARKET";
  return within(hours.post) ? "AFTER_HOURS" : "CLOSED";
}

/**
 * Reads a response body. `answeredAt` is the response's Date header, so the
 * session is decided by the provider's clock and the provider's hours. Entries
 * that are not a US dollar stock or fund with a price, a time and trading
 * hours are left out. Exported for tests.
 * @param {string} text
 * @param {string | null} answeredAt
 * @returns {Map<string, EquityQuote>}
 */
export function parseYahoo(text, answeredAt) {
  const clock = Date.parse(answeredAt ?? "") / 1000;
  if (Number.isNaN(clock)) throw new EquityUnavailableError("yahoo sent no usable Date header");

  let body;
  try {
    // Prices are kept as the text the provider wrote; they never pass through a float.
    body = parseJson(text, (key, value, context) =>
      key === "regularMarketPrice" && typeof value === "number" ? (context?.source ?? null) : value,
    );
  } catch (err) {
    throw new EquityUnavailableError("yahoo sent a body that is not JSON", { cause: err });
  }
  const result = body?.spark?.result;
  if (!Array.isArray(result)) throw new EquityUnavailableError("yahoo sent an unexpected body");

  const quotes = new Map();
  for (const row of result) {
    const meta = row?.response?.[0]?.meta;
    if (!meta || typeof meta.symbol !== "string" || meta.currency !== "USD") continue;
    if (meta.instrumentType !== "EQUITY" && meta.instrumentType !== "ETF") continue;
    if (typeof meta.regularMarketPrice !== "string" || !Number.isSafeInteger(meta.regularMarketTime)) continue;
    const priceE18 = parseFixed(meta.regularMarketPrice, 18);
    const session = sessionAt(clock, meta.currentTradingPeriod);
    if (priceE18 === null || priceE18 === 0n || session === null) continue;
    const timestampIso = new Date(meta.regularMarketTime * 1000).toISOString();
    quotes.set(meta.symbol, { priceE18, timestampIso, session });
  }
  return quotes;
}
