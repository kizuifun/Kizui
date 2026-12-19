import { parseFixed } from "@kizui/sdk/format.js";
import { LOGOS } from "./logos.js";
import { deepen, feeRateOf, PRICE } from "./practice-rules.js";

/** @import { Level } from "./practice-rules.js" */

/*
 * Live stock futures, for the practice page only. The browser reads them
 * straight from Hyperliquid's public data: the markets that trade.xyz runs
 * there. Nothing is ever sent but the question.
 */

const INFO = "https://api.hyperliquid.xyz/info";
const SOCKET = "wss://api.hyperliquid.xyz/ws";
const DEX = "xyz";
/** Over the socket something is said every few seconds. After this much silence it is asked for instead. */
const SILENCE_MS = 15_000;
const WATCH_MS = 5_000;
/** The other end hangs up after a minute without a word. */
const PING_MS = 45_000;
const LONGEST_PAUSE_MS = 30_000;
const MOST_TRADES = 300;
/** Coarser and coarser views of a book. Each holds the next one's first levels, and reaches further. */
const COARSER = [4, 3, 2];

/**
 * @typedef {object} Market
 * @property {string} symbol
 * @property {string} coin
 * @property {bigint} mark
 * @property {bigint} before The mark price a day ago.
 * @property {bigint} volume Dollars over a day, 6 decimals.
 * @property {bigint} openInterest Dollars at the mark price, 6 decimals.
 * @property {string} funding What longs pay shorts every hour, as a part of one.
 * @property {number} sizeDecimals
 * @property {bigint} maxLeverage
 * @property {bigint} feeRate
 */

/** @typedef {{ bids:Level[], asks:Level[] }} Book Best price first on both sides. */
/** @typedef {{ t:number, o:bigint, h:bigint, l:bigint, c:bigint }} Candle */
/** @typedef {{ id:string, t:number, px:bigint, sz:bigint, buy:boolean }} Trade */

/** A decimal of the source, exactly, with 8 places. What lies beyond them is cut. */
export const fixed = (text) => parseFixed(text.replace(/(\.\d{8})\d+$/, "$1"), PRICE);

/**
 * @param {object} body
 * @returns {Promise<any>}
 */
async function ask(body) {
  let res;
  try {
    res = await fetch(INFO, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new Error("The futures market could not be reached. Check your connection.");
  }
  if (res.status === 429) throw new Error("The futures market says it was asked too often. Wait a minute.");
  if (!res.ok) throw new Error(`The futures market did not answer (HTTP ${res.status}).`);
  return res.json();
}

/* -------------------------------------------------------------- socket */

let socket = null;
let pause = 1_000;
let ping;
/** What is listened to, by channel and market. */
const ears = new Map();

const send = (method, subscription) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ method, subscription }));

const nameOf = ({ type, coin, interval }) => [type, coin, interval].filter(Boolean).join(" ");

/** Which ear a message is for. */
function earOf({ channel, data }) {
  if (channel === "l2Book" || channel === "activeAssetCtx") return nameOf({ type: channel, coin: data.coin });
  if (channel === "trades") return nameOf({ type: channel, coin: data[0]?.coin });
  if (channel === "candle") return nameOf({ type: channel, coin: data.s, interval: data.i });
  return channel;
}

function connect() {
  socket = new WebSocket(SOCKET);
  socket.onopen = () => {
    pause = 1_000;
    ping = setInterval(() => socket.send('{"method":"ping"}'), PING_MS);
    for (const ear of ears.values()) {
      send("subscribe", ear.subscription);
      ear.opened?.();
    }
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    ears.get(earOf(message))?.hear(message.data);
  };
  socket.onclose = () => {
    clearInterval(ping);
    setTimeout(connect, pause);
    pause = Math.min(pause * 2, LONGEST_PAUSE_MS);
  };
}

/**
 * @param {object} subscription
 * @param {(data:any) => void} hear
 * @param {() => void} [opened] Called when the line was cut and stands again, and the first time too.
 * @returns {() => void} Stops it.
 */
function listen(subscription, hear, opened) {
  const name = nameOf(subscription);
  ears.set(name, { subscription, hear, opened });
  if (socket) send("subscribe", subscription);
  else connect();
  return () => {
    ears.delete(name);
    send("unsubscribe", subscription);
  };
}

/**
 * Follows something over the socket. It is asked for once at the start, and again whenever the socket says nothing for a while.
 * @param {object} subscription
 * @param {(data:any) => void} hear
 * @param {() => Promise<void>} load
 * @param {(err:Error) => void} fail
 * @returns {() => void}
 */
function live(subscription, hear, load, fail) {
  let heardAt = Date.now();
  const get = () => {
    heardAt = Date.now();
    load().catch(fail);
  };
  const stop = listen(subscription, (data) => {
    heardAt = Date.now();
    hear(data);
  });
  const watch = setInterval(() => Date.now() - heardAt > SILENCE_MS && get(), WATCH_MS);
  get();
  return () => {
    clearInterval(watch);
    stop();
  };
}

/* ------------------------------------------------------------- markets */

/**
 * The figures of one market. null without a price.
 * @param {any} f
 */
function figuresOf(f) {
  const [mark, before] = [fixed(f?.markPx ?? ""), fixed(f?.prevDayPx ?? "")];
  return mark && before ? { mark, before, volume: fixed(f.dayNtlVlm) / 100n, openInterest: (fixed(f.openInterest) * mark) / 10n ** 10n, funding: f.funding } : null;
}

/**
 * The markets of the stocks that Kizui lists, busiest first.
 * @param {any[]} universe
 * @param {any[]} figures
 * @returns {Market[]}
 */
export function marketsOf(universe, figures) {
  return universe
    .flatMap((u, i) => {
      const symbol = u.name.slice(DEX.length + 1);
      const own = figuresOf(figures[i]);
      if (u.isDelisted || !LOGOS.has(symbol) || !own) return [];
      return {
        symbol,
        coin: u.name,
        ...own,
        sizeDecimals: u.szDecimals,
        maxLeverage: BigInt(u.maxLeverage),
        feeRate: feeRateOf(parseFixed(u.deployerFeeScale ?? "1", 4) ?? 10_000n, u.growthMode === "enabled"),
      };
    })
    .sort((a, b) => (a.volume < b.volume ? 1 : -1));
}

/**
 * Every market with its figures, again every few seconds.
 * @param {(markets:Market[], at:number) => void} notify
 * @param {(err:Error) => void} fail
 */
export function followMarkets(notify, fail) {
  let universe = null;
  const load = async () => {
    const [meta, figures] = await ask({ type: "metaAndAssetCtxs", dex: DEX });
    ({ universe } = meta);
    notify(marketsOf(universe, figures), Date.now());
  };
  return live(
    { type: "assetCtxs", dex: DEX },
    ({ dex, ctxs }) => {
      if (dex !== DEX || !universe) return;
      // The figures come without names, in the order of the list. A new market makes the list longer.
      if (ctxs.length === universe.length) notify(marketsOf(universe, ctxs), Date.now());
      else load().catch(fail);
    },
    load,
    fail,
  );
}

/**
 * The figures of one market, about once a second. All of them together come far less often.
 * @param {string} coin
 * @param {(figures:Partial<Market>, at:number) => void} notify
 * @returns {() => void}
 */
export const followMark = (coin, notify) =>
  listen({ type: "activeAssetCtx", coin }, ({ ctx }) => {
    const figures = figuresOf(ctx);
    if (figures) notify(figures, Date.now());
  });

/* ---------------------------------------------------------------- book */

/** @returns {Book} */
const bookOf = ({ levels: [bids, asks] }) => {
  const read = (side) => side.map((l) => ({ px: fixed(l.px), sz: fixed(l.sz) }));
  return { bids: read(bids), asks: read(asks) };
};

/**
 * @param {string} coin
 * @param {(book:Book) => void} notify
 * @param {(err:Error) => void} fail
 */
export const followBook = (coin, notify, fail) =>
  live(
    { type: "l2Book", coin },
    (data) => notify(bookOf(data)),
    async () => notify(bookOf(await ask({ type: "l2Book", coin }))),
    fail,
  );

/**
 * One side of a book as it stands this moment, as deep as it has to be.
 * @param {string} coin
 * @param {"bids" | "asks"} side
 * @param {(levels:Level[]) => boolean} enough
 * @returns {Promise<Level[]>}
 */
export async function readLevels(coin, side, enough) {
  let levels = bookOf(await ask({ type: "l2Book", coin }))[side];
  for (const nSigFigs of COARSER) {
    if (enough(levels)) return levels;
    levels = deepen(levels, bookOf(await ask({ type: "l2Book", coin, nSigFigs }))[side]);
  }
  if (enough(levels)) return levels;
  throw new Error("The order book does not hold that much right now.");
}

/* -------------------------------------------------------------- trades */

/**
 * The latest trades, newest first.
 * @param {string} coin
 * @param {(trades:Trade[]) => void} notify
 */
export function followTrades(coin, notify) {
  let kept = [];
  return listen({ type: "trades", coin }, (data) => {
    const known = new Set(kept.map((t) => t.id));
    const fresh = data.map((t) => ({ id: `${t.time} ${t.tid}`, t: t.time, px: fixed(t.px), sz: fixed(t.sz), buy: t.side === "B" })).filter((t) => !known.has(t.id));
    kept = [...fresh, ...kept].sort((a, b) => b.t - a.t).slice(0, MOST_TRADES);
    notify(kept);
  });
}

/* ------------------------------------------------------------- candles */

const MINUTE_MS = 60_000;
export const INTERVALS = { "1m": MINUTE_MS, "5m": 5 * MINUTE_MS, "15m": 15 * MINUTE_MS, "1h": 60 * MINUTE_MS, "4h": 240 * MINUTE_MS, "1d": 1440 * MINUTE_MS };
const SHOWN = 160;
/** The source keeps this many of each length. */
const KEPT = 5_000;

/** @returns {Candle} */
const candleOf = ({ t, o, h, l, c }) => ({ t, o: fixed(o), h: fixed(h), l: fixed(l), c: fixed(c) });

const readCandles = async (coin, interval, startTime, endTime) =>
  (await ask({ type: "candleSnapshot", req: { coin, interval, startTime, endTime } })).map(candleOf);

/**
 * @param {string} coin
 * @param {keyof typeof INTERVALS} interval
 * @param {(candles:Candle[]) => void} notify
 * @param {(err:Error) => void} fail
 */
export function followCandles(coin, interval, notify, fail) {
  let candles = null;
  let stopped = false;
  const load = async () => {
    const now = Date.now();
    const read = await readCandles(coin, interval, now - SHOWN * INTERVALS[interval], now);
    if (stopped) return;
    candles = read;
    notify(candles);
  };
  const get = () => load().catch((err) => stopped || fail(err));
  const stop = listen(
    { type: "candle", coin, interval },
    (data) => {
      if (!candles) return;
      const candle = candleOf(data);
      const last = candles.at(-1);
      if (last && candle.t < last.t) return;
      candles = [...(last?.t === candle.t ? candles.slice(0, -1) : candles), candle].slice(-SHOWN);
      notify(candles);
    },
    // What was missed while the line was down.
    () => candles && void get(),
  );
  get();
  return {
    retry: get,
    stop() {
      stopped = true;
      stop();
    },
  };
}

/**
 * Every candle that began in a stretch of time, as fine as the source still has them.
 * @param {string} coin
 * @param {number} from
 * @param {number} to
 * @returns {Promise<Candle[]>}
 */
export function candlesBetween(coin, from, to) {
  const interval = Object.keys(INTERVALS).find((name) => to - from < INTERVALS[name] * (KEPT - 10)) ?? "1d";
  const length = INTERVALS[interval];
  // The candle that `from` falls into also holds prices from before it.
  const start = Math.ceil(from / length) * length;
  return start > to ? Promise.resolve([]) : readCandles(coin, interval, start, to);
}
