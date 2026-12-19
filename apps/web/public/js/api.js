import { REFRESH_MS } from "./site.js";

/**
 * @import { Verdict } from "@kizui/sdk/types.js"
 * @import { HistoryAnswer } from "../../src/handlers.js"
 * @import { SpreadsAnswer } from "../../src/market.js"
 * @import { ApiCode } from "../../src/api.js"
 */

/* Everything the pages ask the API for. The shapes are those of src/handlers.js. */

/** @typedef {SpreadsAnswer} Spreads */
/** @typedef {Spreads["stocks"][number]} Stock */
/** @typedef {HistoryAnswer} History */

/**
 * One pool of a /api/route-quote answer.
 * @typedef {object} RoutePool
 * @property {string} pool
 * @property {string} quoteToken
 * @property {number} feeTier
 * @property {boolean} routable
 * @property {string | null} netPricePerShare
 * @property {string | null} netSpreadBps
 * @property {string | null} amountIn
 * @property {string | null} quotedOutput
 * @property {string | null} minAmountOut
 * @property {string | null} gasUnits
 * @property {string | null} gasUsd
 * @property {string | null} priceImpactBps
 * @property {string | null} failure
 * @property {{ signature:string, args:string[] } | null} routerCall
 */

/**
 * Only an answer about buying carries a verdict and a round trip.
 * @typedef {object} RouteQuote
 * @property {string} symbol
 * @property {string} token
 * @property {"buy" | "sell"} side
 * @property {string} usdSize
 * @property {string | null} wallStPrice
 * @property {string} bestPool
 * @property {Verdict} [verdict]
 * @property {string | null} [roundTripUsd]
 * @property {RoutePool[]} pools
 */

/**
 * Where an answer came from.
 * @typedef {object} Meta
 * @property {string | null} takenAt
 * @property {string | null} blockNumber
 * @property {string | null} rpc
 * @property {string | null} equitySource
 * @property {string | null} equitySession
 * @property {string | null} equityAt
 */

/**
 * @template T
 * @typedef {object} Answer
 * @property {boolean} loading True until the first answer, and again while a first answer is being retried.
 * @property {T | null} data The newest data. It stays when a later refresh fails, with `error` set beside it.
 * @property {Meta | null} meta
 * @property {{ code:ApiCode | "UNREACHABLE", message:string } | null} error `message` is the API's own, as a sentence.
 */

const WAITING = { loading: true, data: null, meta: null, error: null };
const NOTHING = { loading: false, data: null, meta: null, error: null };

/** An answer younger than this is used again instead of asked for again. */
const FRESH_MS = 15_000;
const RETRY_AFTER_FAILURE_MS = 30_000;
const KEEP_UNUSED = 20;

export const SPREADS_PATH = "/api/spreads";
const CHAIN_PATH = "/api/chain-status";

/**
 * These two are on nearly every page. Their last answer goes along to the next
 * page, so that following a link does not start from nothing. No longer than a
 * minute: an older one would look like news.
 */
const CARRIED = new Set([SPREADS_PATH, CHAIN_PATH]);
const CARRY_MS = 60_000;

/** One entry per request, so that all parts of a page share one answer and one timer. */
const entries = new Map();

/** @param {string} path */
function entryOf(path) {
  let entry = entries.get(path);
  if (!entry) {
    entry = { answer: WAITING, answeredAt: 0, pending: null, timer: undefined, readers: new Set(), ...carried(path) };
    entries.set(path, entry);
  }
  return entry;
}

/** @param {string} path */
function carried(path) {
  if (!CARRIED.has(path)) return null;
  try {
    const { answer, answeredAt } = JSON.parse(sessionStorage.getItem(`kizui:${path}`));
    const age = Date.now() - answeredAt;
    return age >= 0 && age < CARRY_MS ? { answer, answeredAt } : null;
  } catch {
    return null;
  }
}

/** @param {string} path */
function carry(path, { answer, answeredAt }) {
  if (!CARRIED.has(path) || answer.data === null || answer.error) return;
  try {
    sessionStorage.setItem(`kizui:${path}`, JSON.stringify({ answer, answeredAt }));
  } catch {
    // Storage is blocked or full. The next page asks for itself.
  }
}

function publish(entry, answer) {
  entry.answer = answer;
  for (const r of [...entry.readers]) r.notify(answer);
}

/**
 * @param {string} path
 * @returns {Promise<void>}
 */
function load(path) {
  const entry = entryOf(path);
  clearTimeout(entry.timer);
  entry.pending ??= read(path).then((answer) => {
    entry.pending = null;
    entry.answeredAt = Date.now();
    publish(entry, answer.error && entry.answer.data !== null ? { ...entry.answer, error: answer.error } : answer);
    carry(path, entry);
    schedule(path);
  });
  return entry.pending;
}

/**
 * Sets the next refresh, if anyone reading wants one and the page can be seen.
 * @param {string} path
 */
function schedule(path) {
  const entry = entryOf(path);
  clearTimeout(entry.timer);
  const every = Math.min(...[...entry.readers].map((r) => r.refreshMs));
  if (!Number.isFinite(every) || document.hidden || entry.pending) return;
  const wait = entry.answer.error ? Math.max(every, RETRY_AFTER_FAILURE_MS) : every;
  entry.timer = setTimeout(() => void load(path), Math.max(0, entry.answeredAt + wait - Date.now()));
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    for (const path of entries.keys()) schedule(path);
  });
}

/**
 * Reads one /api route for as long as it is wanted. `notify` is called at once
 * with what is known, and with every answer after that. With `refreshMs` the
 * route is asked again that often while the page is visible.
 * @param {string} path
 * @param {number} refreshMs
 * @param {(answer:Answer<any>) => void} notify
 * @returns {{ stop:() => void, retry:() => void }} `retry` sends exactly the same request.
 */
export function follow(path, refreshMs, notify) {
  const entry = entryOf(path);
  const reader = { notify, refreshMs };
  entry.readers.add(reader);
  notify(entry.answer);
  if (Date.now() - entry.answeredAt > FRESH_MS) void load(path);
  else schedule(path);
  return {
    stop() {
      entry.readers.delete(reader);
      schedule(path);
      const unused = [...entries].filter(([, e]) => e.readers.size === 0 && !e.pending);
      for (const [old] of unused.slice(0, Math.max(0, unused.length - KEEP_UNUSED))) entries.delete(old);
    },
    retry() {
      if (entry.answer.data === null) publish(entry, WAITING);
      void load(path);
    },
  };
}

/**
 * Resolves once `path` has been answered, well or badly.
 * @param {string} path
 * @returns {Promise<void>}
 */
export const firstAnswer = (path) => (entryOf(path).answeredAt > 0 ? Promise.resolve() : load(path));

/** @param {(answer:Answer<Spreads>) => void} notify */
export const followSpreads = (notify) => follow(SPREADS_PATH, REFRESH_MS, notify);

/** @param {(answer:Answer<{ blockNumber:string, newestSnapshot:{ takenAt:string } | null }>) => void} notify */
export const followChain = (notify) => follow(CHAIN_PATH, REFRESH_MS / 2, notify);

/**
 * @param {{ symbol:string, usdSize:string, side:"buy" | "sell", slippageBps:string }} request
 * @param {(answer:Answer<RouteQuote>) => void} notify
 */
export const followRoute = (request, notify) => follow(`/api/route-quote?${new URLSearchParams(request)}`, REFRESH_MS, notify);

/**
 * @param {{ symbol:string, days:string }} request
 * @param {(answer:Answer<History>) => void} notify
 */
export const followHistory = (request, notify) => follow(`/api/history?${new URLSearchParams(request)}`, REFRESH_MS * 2, notify);

/**
 * Whether a token only shares its ticker with another. The API prices the deepest of them and no other.
 * @param {{ symbol:string, token:string, wallStPrice?:string | null }} stock
 * @param {Spreads} spreads
 * @returns {boolean}
 */
export const isCopy = (stock, { stocks, unquoted }) =>
  (stock.wallStPrice ?? null) === null && [...stocks, ...unquoted].some((s) => s.symbol === stock.symbol && s.token !== stock.token);

/**
 * Every ticker there is something to say about, in order.
 * @param {Spreads} spreads
 * @returns {string[]}
 */
export const symbolsOf = ({ stocks, unquoted }) => [...new Set([...stocks, ...unquoted].map((s) => s.symbol))].sort();

/** The host can cut a request off before its answer is complete. Such a request is sent again after each of these. */
const CUT_OFF_PAUSES_MS = [700, 1_500, 3_000, 6_000];

/**
 * Asks once, and again if the answer was cut off, even after a status of 200. An answer of the API's own, good or bad, is final.
 * @param {string} path
 * @param {number[]} [pauses]
 * @returns {Promise<Answer<unknown>>}
 */
export async function read(path, pauses = CUT_OFF_PAUSES_MS) {
  const failed = (code, message) => ({ ...NOTHING, error: { code, message } });
  let res;
  try {
    res = await fetch(path);
  } catch {
    return failed("UNREACHABLE", "The server could not be reached. Check your connection.");
  }
  try {
    const body = await res.json();
    if (body.ok) return { loading: false, data: body.data, meta: body.meta, error: null };
    return failed(body.error.code, sentence(body.error.message));
  } catch {
    const [pause, ...later] = pauses;
    if ((res.ok || res.status >= 500) && pause !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, pause));
      return read(path, later);
    }
    return failed("UNREACHABLE", `The server did not finish its answer (HTTP ${res.status}). Try again in a moment.`);
  }
}

/** @param {string} text */
const sentence = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
