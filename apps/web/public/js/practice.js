import { formatFixed, parseFixed } from "@kizui/sdk/format.js";
import { candleChart } from "./candles.js";
import { fill, h, stay } from "./dom.js";
import { exact, money, newYork, price } from "./format.js";
import { followBook, followCandles, followMark, followMarkets, followTrades, INTERVALS, readLevels } from "./futures.js";
import { button, choice, dataRows, failed, field, loading, none, stockLogo } from "./parts.js";
import { practiceAccount } from "./practice-account.js";
import { depthOf, DOLLAR, equityOf, liquidationOf, mostMargin, openOn, PRICE, priceOf, START, worthOf } from "./practice-rules.js";

/**
 * @import { Book, Market } from "./futures.js"
 * @import { Closed, Order, Position, Side } from "./practice-rules.js"
 * @import { Child } from "./dom.js"
 */

const BOOK_ROWS = 8;
const TRADE_ROWS = 18;
const NOTE_MS = 8_000;
const SURE_MS = 4_000;
/** Figures older than this are called old. */
const OLD_MS = 30_000;
/** How long a deeper look at the book is good for a preview. */
const DEEP_MS = 5_000;

const REASONS = { CLOSED: "Closed", TAKE_PROFIT: "Take profit", STOP_LOSS: "Stop loss", LIQUIDATED: "Liquidated" };
const WORD = { long: "Long", short: "Short" };
/** To the second, because trades come in by the second. */
const CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

const place = (name) => document.querySelector(`[data-practice="${name}"]`);
const places = {
  money: place("money"),
  markets: place("markets"),
  head: place("head"),
  chart: place("chart"),
  book: place("book"),
  ticket: place("ticket"),
  positions: place("positions"),
  source: place("source"),
};

/** @type {Market[] | null} */
let markets = null;
let marketsError = null;
let heardAt = 0;
let search = "";
let chosen = new URLSearchParams(location.search).get("symbol")?.slice(0, 40).toUpperCase() || "NVDA";

/** @type {Book | null} */
let book = null;
let trades = [];
let candles = null;
let candlesError = null;
let candleReading = null;
let interval = "5m";
let bookTab = "book";
let listTab = "positions";

/** @type {{ side:Side, margin:string, leverage:bigint, stops:boolean, takeProfit:string, stopLoss:string }} */
const form = { side: "long", margin: "", leverage: 5n, stops: false, takeProfit: "", stopLoss: "" };
let opening = false;
/** What last happened, said under the button for a while. */
let note = null;
let noteTimer;
/** The last deeper look at the book, for a preview that the book on screen is too small for. */
let deep = null;
let sure = false;

const account = practiceAccount(() => {
  followMarks();
  draw();
});
const chart = candleChart();

/** @returns {Market | null} */
const market = () => markets?.find((m) => m.symbol === chosen) ?? null;
const markOf = (coin) => markets?.find((m) => m.coin === coin)?.mark ?? null;
const dollars = (value, signed = false, digits = 2) => money(value, DOLLAR, digits, signed);

/** A part of a whole as a percentage with two places, cut like an amount of dollars: a loss never looks smaller than it is. */
const percent = (part, whole) => formatFixed((part * 10_000n - (part < 0n ? whole - 1n : 0n)) / whole, 2, { padFraction: true, signed: true, suffix: "%" });

/** Dollars in thousands, millions or billions. */
function short(value) {
  const [digits, letter] = value >= 10n ** 15n ? [15, "B"] : value >= 10n ** 12n ? [12, "M"] : value >= 10n ** 9n ? [9, "K"] : [DOLLAR, ""];
  return `${money(value, digits)}${letter}`;
}

const tone = (value) => (value > 0n ? "up" : value < 0n ? "down" : "");

/** Makes a handler that changes something and then draws. */
const then = (change) => (given) => {
  change(given);
  draw();
};

/** @param {Array<[label:string, value:Child]>} facts */
const factsOf = (facts) => facts.map(([label, value]) => h("div", { key: label }, h("dt", null, label), h("dd", null, value)));

/**
 * @param {Array<[name:string, text:Child]>} tabs
 * @param {string} open
 * @param {(name:string) => void} onOpen
 */
const tabsOf = (tabs, open, onOpen) =>
  h(
    "div",
    { class: "tabs", key: "tabs" },
    tabs.map(([name, text]) => h("button", { type: "button", "aria-pressed": String(open === name), onclick: () => onOpen(name) }, text)),
  );

/* ------------------------------------------------------------- drawing */

let queued = false;

/** Draws once for everything that arrived since the last frame. A page nobody sees is drawn when it is seen. */
function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const now = account.read();
    drawMoney(now);
    drawMarkets();
    drawHead();
    drawChart(now);
    drawBook();
    drawTicket(now);
    drawLists(now);
    drawSource();
  });
}

function drawMoney(now) {
  const equity = equityOf(now, (p) => markOf(p.coin));
  const result = equity === null ? null : equity - START;
  const tile = (label, text, className) => h("div", { key: label }, h("dt", null, label), h("dd", { class: className }, text ?? none("waiting for prices")));
  fill(
    places.money,
    h(
      "dl",
      { class: "practice-money" },
      tile("Account", equity === null ? null : dollars(equity)),
      tile("Free", dollars(now.cash)),
      tile("Result after fees", result === null ? null : dollars(result, true), result === null ? null : tone(result)),
    ),
    button(sure ? "Really start over?" : "Start over", {
      onclick: then(() => {
        if (sure) account.startOver();
        else setTimeout(then(() => (sure = false)), SURE_MS);
        sure = !sure;
      }),
    }),
  );
}

function drawMarkets() {
  if (!markets) {
    return fill(places.markets, marketsError ? failed("The markets did not load", marketsError, () => location.reload()) : loading("the markets", 8));
  }
  const found = markets.filter((m) => m.symbol.includes(search.trim().toUpperCase()));
  fill(
    places.markets,
    field({ id: "search", label: "Find a stock", value: search, onInput: then((v) => (search = v)), props: { autocomplete: "off", spellcheck: "false", placeholder: "Ticker" } }),
    h(
      "ul",
      { class: "market-list" },
      found.map((m) =>
        h(
          "li",
          { key: m.symbol },
          h(
            "button",
            { type: "button", "aria-pressed": String(m.symbol === chosen), onclick: () => choose(m.symbol) },
            stockLogo(m.symbol),
            h("strong", null, m.symbol),
            h("span", { class: "figure" }, price(m.mark)),
            h("small", { class: `figure ${tone(m.mark - m.before)}` }, percent(m.mark - m.before, m.before)),
          ),
        ),
      ),
      found.length === 0 && h("li", { key: "none", class: "dim" }, "No stock with that ticker has a futures market."),
    ),
  );
}

function drawHead() {
  const m = market();
  if (!m) return fill(places.head, markets ? h("p", null, `${chosen} has no futures market to practise on. Pick another stock.`) : marketsError ? null : loading(chosen, 1));
  fill(
    places.head,
    h(
      "div",
      { class: "market-name" },
      h("h2", { class: "with-logo" }, stockLogo(m.symbol), m.symbol),
      h("output", { class: "market-price" }, price(m.mark)),
      h("span", { class: `figure ${tone(m.mark - m.before)}` }, `${percent(m.mark - m.before, m.before)} in a day`),
    ),
    h(
      "dl",
      { class: "market-facts" },
      factsOf([
        ["Traded in a day", short(m.volume)],
        ["Open interest", short(m.openInterest)],
        ["Funding an hour", formatFixed(exact(m.funding), 16, { maxFraction: 5, signed: true, suffix: "%" })],
        ["Highest leverage", `${m.maxLeverage}x`],
      ]),
    ),
  );
}

function drawChart(now) {
  const m = market();
  if (!m) return fill(places.chart, markets || marketsError ? null : loading("the chart", 6));
  const tick = interval === "trades";
  const ready = tick || candles;
  fill(
    places.chart,
    choice({
      id: "interval",
      label: "What the chart shows",
      value: interval,
      onChange: (v) => {
        interval = v;
        readChart();
        draw();
      },
      options: [["trades", "Trades"], ...Object.keys(INTERVALS).map((i) => [i, i])],
    }),
    ready
      ? stay(chart.el)
      : candlesError
        ? failed("The chart did not load", candlesError, then(() => {
            candlesError = null;
            candleReading.retry();
          }))
        : loading("the chart", 6),
  );
  if (!ready) return;
  const lines = now.positions
    .filter((p) => p.symbol === chosen)
    .flatMap((p) => [
      { label: `${WORD[p.side]} entry`, price: priceOf(p.cost, p.size) },
      { label: "Liquidation", price: liquidationOf(p), className: "danger" },
      { label: "Take profit", price: p.takeProfit },
      { label: "Stop loss", price: p.stopLoss },
    ])
    .filter((l) => l.price !== null);
  chart.draw({ candles: tick ? null : candles, trades, mark: m.mark, lines, label: `The price of ${chosen} futures` });
}

/** @param {Child[]} cells */
const ladderHead = (...cells) => h("li", { key: "head", class: "ladder-head" }, cells.map((c) => h("span", null, c)));

function drawBook() {
  const m = market();
  if (!m) return fill(places.book);
  const size = (value) => formatFixed(value, PRICE, { maxFraction: m.sizeDecimals });
  const tabs = tabsOf([["book", "Order book"], ["trades", "Trades"]], bookTab, then((name) => (bookTab = name)));
  if (bookTab === "trades") {
    const row = (t) =>
      h("li", { key: t.id, class: t.buy ? "up" : "down" }, h("span", null, t.buy ? "+ " : "− ", price(t.px)), h("span", null, size(t.sz)), h("span", null, CLOCK.format(t.t)));
    return fill(
      places.book,
      tabs,
      trades.length > 0 ? h("ol", { class: "ladder" }, ladderHead("Price", "Shares", "New York"), trades.slice(0, TRADE_ROWS).map(row)) : h("p", { class: "dim" }, "No trade has come in yet."),
    );
  }
  if (!book?.bids.length || !book.asks.length) return fill(places.book, tabs, loading("the order book", 8));

  const summed = (side) => side.slice(0, BOOK_ROWS).map((l, i) => ({ ...l, sum: depthOf(side.slice(0, i + 1)) }));
  const [bids, asks] = [summed(book.bids), summed(book.asks)];
  const most = [bids.at(-1).sum, asks.at(-1).sum].reduce((a, b) => (a > b ? a : b)) || 1n;
  const row = (className) => (l, i) =>
    h("li", { key: `${className} ${i}`, class: className, style: `--deep:${(l.sum * 100n) / most}%` }, h("span", null, price(l.px)), h("span", null, size(l.sz)), h("span", null, short(l.sum)));
  const spread = asks[0].px - bids[0].px;
  fill(
    places.book,
    tabs,
    h(
      "ol",
      { class: "ladder" },
      ladderHead("Price", "Shares", "Up to here"),
      asks.map(row("down")).reverse(),
      h("li", { key: "spread", class: "ladder-gap" }, h("span", null, "Spread"), h("span", null, price(spread)), h("span", null, formatFixed((spread * 1_000_000n) / asks[0].px, 4, { suffix: "%" }))),
      bids.map(row("up")),
    ),
  );
}

/* -------------------------------------------------------------- ticket */

/**
 * @param {string} text
 * @param {number} decimals
 * @returns {{ value:bigint | null, wrong:string | undefined }} Nothing typed is not wrong.
 */
function typed(text, decimals) {
  if (text === "") return { value: null, wrong: undefined };
  const value = parseFixed(text, decimals);
  return value === null || value === 0n ? { value: null, wrong: "Enter a plain number, such as 250." } : { value, wrong: undefined };
}

/**
 * The book for a preview: what is on screen, or a deeper look when that holds too little.
 * @param {Market} m
 * @param {bigint} wanted In dollars.
 */
function levelsFor(m, wanted) {
  if (!book) return null;
  const side = form.side === "long" ? "asks" : "bids";
  const enough = (levels) => depthOf(levels) >= wanted;
  if (enough(book[side])) return book[side];
  const about = `${m.coin} ${side}`;
  const last = deep?.about === about ? deep : null;
  const usable = last?.levels && enough(last.levels) ? last.levels : null;
  const settled = last?.error ? last.wanted === wanted : usable !== null && Date.now() - last.at < DEEP_MS;
  if (!settled && !last?.reading) {
    const look = { about, wanted, reading: true, levels: usable, at: 0, error: null };
    deep = look;
    readLevels(m.coin, side, enough)
      .then((levels) => Object.assign(look, { levels, at: Date.now() }))
      .catch((err) => Object.assign(look, { levels: null, error: err.message }))
      .finally(then(() => (look.reading = false)));
  }
  return usable;
}

function drawTicket(now) {
  const m = market();
  if (!m) return fill(places.ticket, markets || marketsError ? null : loading("the order form", 6));
  const leverage = form.leverage > m.maxLeverage ? m.maxLeverage : form.leverage;
  const most = mostMargin(now.cash, leverage, m.feeRate);
  const margin = typed(form.margin, DOLLAR);
  const takeProfit = typed(form.stops ? form.takeProfit : "", PRICE);
  const stopLoss = typed(form.stops ? form.stopLoss : "", PRICE);
  /** @type {Order | null} */
  const order =
    margin.value === null || takeProfit.wrong || stopLoss.wrong
      ? null
      : {
          symbol: m.symbol,
          coin: m.coin,
          side: form.side,
          margin: margin.value,
          leverage,
          maxLeverage: m.maxLeverage,
          feeRate: m.feeRate,
          sizeDecimals: m.sizeDecimals,
          takeProfit: takeProfit.value,
          stopLoss: stopLoss.value,
        };
  const tooMuch = order !== null && order.margin > now.cash ? "That is more than the practice dollars you have free." : null;
  const levels = order && !tooMuch ? levelsFor(m, order.margin * leverage) : null;
  const preview = levels && openOn(now, order, levels, m.mark, { id: "preview", now: Date.now() });
  const p = preview?.position ?? null;
  const problem = tooMuch ?? preview?.problem ?? (order && !levels ? (deep?.error ?? null) : null);
  const liquidation = p && liquidationOf(p);
  const blank = () => none("–");

  fill(
    places.ticket,
    h(
      "div",
      { class: "sides", role: "group", "aria-label": "Direction" },
      ["long", "short"].map((s) => {
        const letter = s === "long" ? "B" : "S";
        return h(
          "button",
          { type: "button", class: `btn ${s}`, "aria-pressed": String(form.side === s), "aria-keyshortcuts": letter, onclick: then(() => (form.side = s)) },
          WORD[s],
          h("kbd", { "aria-hidden": "true" }, letter),
        );
      }),
    ),
    h("p", { class: "note" }, form.side === "long" ? "You gain when the price rises." : "You gain when the price falls."),
    field({
      id: "margin",
      label: "Margin in practice dollars",
      figures: true,
      value: form.margin,
      onInput: then((v) => (form.margin = v.trim())),
      hint: `${dollars(now.cash)} free`,
      error: margin.wrong,
      props: { placeholder: "0.00", autocomplete: "off" },
    }),
    h(
      "div",
      { class: "quick", role: "group", "aria-label": "Part of what is free" },
      [["25%", 4n], ["50%", 2n], ["Max", 1n]].map(([text, parts]) => {
        const part = most / parts;
        const cents = part - (part % 10_000n);
        return button(text, { disabled: cents === 0n, onclick: then(() => (form.margin = formatFixed(cents, DOLLAR, { grouping: false }))) });
      }),
    ),
    h(
      "div",
      { class: "field leverage" },
      h("label", { for: "leverage" }, "Leverage", h("output", { for: "leverage" }, `${leverage}x`)),
      h("input", { id: "leverage", type: "range", min: "1", max: String(m.maxLeverage), step: "1", value: String(leverage), oninput: then((e) => (form.leverage = BigInt(e.currentTarget.value))) }),
      h("div", { class: "ends note", "aria-hidden": "true" }, h("span", null, "1x"), h("span", null, `${m.maxLeverage}x`)),
    ),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: form.stops, onchange: then((e) => (form.stops = e.currentTarget.checked)) }), "Take profit and stop loss"),
    form.stops &&
      h(
        "div",
        { class: "stops", key: "stops" },
        field({ id: "take-profit", label: "Take profit at", figures: true, value: form.takeProfit, onInput: then((v) => (form.takeProfit = v.trim())), error: takeProfit.wrong, props: { placeholder: "Price", autocomplete: "off" } }),
        field({ id: "stop-loss", label: "Stop loss at", figures: true, value: form.stopLoss, onInput: then((v) => (form.stopLoss = v.trim())), error: stopLoss.wrong, props: { placeholder: "Price", autocomplete: "off" } }),
      ),
    h(
      "div",
      { key: "sums" },
      dataRows([
        ["Position", p ? dollars(p.cost) : blank()],
        ["Shares", p ? formatFixed(p.size, PRICE, { maxFraction: m.sizeDecimals }) : blank()],
        ["Entry price", p ? price(priceOf(p.cost, p.size)) : blank()],
        ["Liquidation price", p ? (liquidation === null ? none("none at 1x") : price(liquidation)) : blank()],
        ["Fee to open", p ? dollars(p.fee, false, 4) : blank()],
        ["Result right after opening", p ? dollars(worthOf(p, m.mark).net, true) : blank()],
      ]),
    ),
    h(
      "button",
      { type: "button", class: `btn submit ${form.side}`, key: "submit", disabled: opening || !p || problem !== null, onclick: () => void open(order) },
      opening ? "Opening" : order ? `Open practice ${form.side}` : "Enter a margin",
    ),
    h("p", { key: "note", class: problem ? "note wrong" : "note", role: "status" }, problem ?? note ?? (order && !p ? "Reading further into the order book." : "Pretend money. No wallet is used.")),
  );
}

/** @param {string} text */
function say(text) {
  note = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(then(() => (note = null)), NOTE_MS);
  draw();
}

/** @param {Order} order */
async function open(order) {
  opening = true;
  draw();
  try {
    const problem = await account.open(order, () => markOf(order.coin));
    if (problem === null) {
      const [made] = account.read().positions;
      form.margin = "";
      listTab = "positions";
      say(`Opened a practice ${order.side} of ${dollars(made.cost)} in ${order.symbol}.`);
    } else say(`Nothing was opened. ${problem}`);
  } catch (err) {
    say(`Nothing was opened. ${err.message}`);
  } finally {
    opening = false;
    draw();
  }
}

/* ----------------------------------------------------------- positions */

function drawLists(now) {
  const open = listTab === "positions";
  const rows = open ? now.positions.map(positionCard) : now.history.map(historyCard);
  const tab = (text, n) => [`${text} `, h("span", { class: "figure" }, n)];
  fill(
    places.positions,
    tabsOf([["positions", tab("Positions", now.positions.length)], ["history", tab("History", now.history.length)]], listTab, then((name) => (listTab = name))),
    rows.length > 0
      ? h("ul", { class: "position-list", key: listTab }, rows)
      : h("p", { class: "dim", key: "none" }, open ? "No open positions. Pick a stock, choose long or short, and open one." : "Nothing closed yet."),
    !account.kept() && h("p", { class: "note wrong", key: "unkept" }, "This browser does not let the page store anything, so the account is gone when you leave."),
  );
}

/** @param {{ symbol:string, side:Side, leverage:bigint }} p */
const nameLine = ({ symbol, side, leverage }) => [stockLogo(symbol), h("strong", null, symbol), h("span", { class: `side ${side}` }, `${WORD[side]} ${leverage}x`)];

/** @param {bigint} net @param {bigint} margin */
const netOf = (net, margin) => h("span", { class: `net ${tone(net)}` }, dollars(net, true), " ", h("small", null, percent(net, margin)));

/** @param {Position} p */
function positionCard(p) {
  const mark = markOf(p.coin);
  const doing = account.busy.get(p.id);
  const liquidation = liquidationOf(p);
  const close = () => account.close(p.id).catch((err) => say(`${p.symbol} is still open. ${err.message}`));
  return h(
    "li",
    { key: p.id },
    h(
      "div",
      { class: "position-top" },
      h("button", { type: "button", class: "position-name", onclick: () => choose(p.symbol) }, nameLine(p)),
      mark === null ? h("span", { class: "net" }, none("waiting for a price")) : netOf(worthOf(p, mark).net, p.margin),
      button(doing ?? "Close", { disabled: doing !== undefined, "aria-label": `${doing ?? "Close"}: ${p.symbol} ${p.side}`, onclick: () => void close() }),
    ),
    h(
      "dl",
      null,
      factsOf([
        ["Position", dollars(p.cost)],
        ["Margin", dollars(p.margin)],
        ["Entry", price(priceOf(p.cost, p.size))],
        ["Price now", mark === null ? none("waiting") : price(mark)],
        ["Liquidation", liquidation === null ? none("none") : price(liquidation)],
        ["Take profit", p.takeProfit === null ? none("none") : price(p.takeProfit)],
        ["Stop loss", p.stopLoss === null ? none("none") : price(p.stopLoss)],
      ]),
    ),
  );
}

/** @param {Closed} c */
const historyCard = (c) =>
  h(
    "li",
    { key: c.id },
    h("div", { class: "position-top" }, h("span", { class: "position-name" }, nameLine(c)), h("span", { class: "dim" }, REASONS[c.reason]), netOf(c.net, c.margin)),
    h(
      "dl",
      null,
      factsOf([
        ["Margin", dollars(c.margin)],
        ["Entry", price(c.entry)],
        ["Exit", price(c.exit)],
        ["Opened", newYork(new Date(c.openedAt).toISOString())],
        ["Closed", newYork(new Date(c.closedAt).toISOString())],
      ]),
    ),
  );

function drawSource() {
  if (heardAt === 0) return;
  const old = Date.now() - heardAt > OLD_MS;
  fill(
    places.source,
    h("span", null, `Prices, order book and trades of the trade.xyz futures on Hyperliquid, ${CLOCK.format(heardAt)} New York.`),
    " ",
    old && h("span", { class: "stale" }, `Nothing newer has come in since, so these are older figures. ${marketsError ?? ""}`),
  );
}

/* ------------------------------------------------------------- reading */

let stopReading = () => {};

function readChart() {
  candleReading?.stop();
  candleReading = null;
  candles = null;
  candlesError = null;
  const m = market();
  if (!m || interval === "trades") return;
  const drawn = then((next) => {
    candles = next;
    candlesError = null;
  });
  candleReading = followCandles(m.coin, interval, drawn, then((err) => (candlesError = err.message)));
}

/** Follows the chosen market and nothing else. */
function readMarket() {
  stopReading();
  book = null;
  trades = [];
  deep = null;
  const m = market();
  // When the book cannot be read it stays empty on the page, and it is asked for again by itself.
  const stops = m ? [followBook(m.coin, then((next) => (book = next)), () => {}), followTrades(m.coin, then((next) => (trades = next)))] : [];
  stopReading = () => stops.forEach((stop) => stop());
  readChart();
}

/** What stops each of them, by market. */
const marks = new Map();

/** Follows the price of the chosen market and of every open position, second by second. */
function followMarks() {
  if (!markets) return;
  const wanted = new Set([market()?.coin, ...account.read().positions.map((p) => p.coin)].filter(Boolean));
  for (const [coin, stop] of marks) {
    if (wanted.has(coin)) continue;
    stop();
    marks.delete(coin);
  }
  for (const coin of wanted) {
    if (marks.has(coin)) continue;
    marks.set(
      coin,
      followMark(coin, (figures, at) => heard(markets.map((m) => (m.coin === coin ? { ...m, ...figures } : m)), at)),
    );
  }
}

/**
 * @param {Market[]} next
 * @param {number} at
 */
function heard(next, at) {
  markets = next;
  heardAt = at;
  marketsError = null;
  account.check(markets);
  draw();
}

/** @param {string} symbol */
function choose(symbol) {
  if (symbol === chosen) return;
  chosen = symbol;
  // A price typed for one stock means nothing for another.
  form.takeProfit = "";
  form.stopLoss = "";
  history.replaceState(null, "", `?${new URLSearchParams({ symbol })}`);
  readMarket();
  followMarks();
  draw();
}

followMarkets(
  (next, at) => {
    const first = markets === null;
    heard(next, at);
    if (!first) return;
    readMarket();
    followMarks();
  },
  then((err) => (marketsError = err.message)),
);

const TYPING = "input:not([type=range], [type=checkbox], [type=radio]), select, textarea, dialog";
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.(TYPING)) return;
  const side = { b: "long", s: "short" }[e.key.toLowerCase()];
  if (!side) return;
  form.side = side;
  draw();
});

draw();
// Says so when the figures grow old, although nothing arrives then.
setInterval(draw, OLD_MS / 2);
