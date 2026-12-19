/*
 * The arithmetic of the practice page: what an order costs against a real
 * order book, when a position is liquidated, and what it is worth. Every
 * amount is a bigint, and every rounding goes against the trader.
 *
 * Prices and sizes have 8 decimals, dollars have 6, fee rates have 9.
 */

export const PRICE = 8;
export const DOLLAR = 6;
const FEE = 9;
/** A price times a size has 16 decimals. Divided by this it is dollars. */
const TO_DOLLARS = 10n ** 10n;

/** What a new account holds, in practice dollars. */
export const START = 10_000_000_000n;
/** The smallest position the real market takes: 10 dollars. */
const SMALLEST = 10_000_000n;
const MOST_POSITIONS = 20;
const MOST_HISTORY = 100;

/** @typedef {"long" | "short"} Side */
/** @typedef {{ px:bigint, sz:bigint }} Level One price of an order book. */
/** @typedef {"CLOSED" | "TAKE_PROFIT" | "STOP_LOSS" | "LIQUIDATED"} Reason */

/**
 * @typedef {object} Position
 * @property {string} id
 * @property {string} symbol
 * @property {string} coin Its name at the source of the prices.
 * @property {Side} side
 * @property {bigint} size Shares.
 * @property {bigint} cost What the shares were bought or sold for, in dollars.
 * @property {bigint} margin
 * @property {bigint} leverage
 * @property {bigint} maxLeverage The market's, which decides the liquidation price.
 * @property {bigint} feeRate
 * @property {bigint} fee Paid when it was opened.
 * @property {bigint | null} takeProfit
 * @property {bigint | null} stopLoss
 * @property {number} openedAt
 * @property {number} checkedAt Up to when it is known that nothing closed it.
 */

/**
 * @typedef {object} Closed
 * @property {string} id
 * @property {string} symbol
 * @property {Side} side
 * @property {bigint} size
 * @property {bigint} leverage
 * @property {bigint} margin
 * @property {bigint} entry
 * @property {bigint} exit
 * @property {bigint} net What it added to the account or took from it, both fees included.
 * @property {Reason} reason
 * @property {number} openedAt
 * @property {number} closedAt
 */

/**
 * @typedef {object} Account
 * @property {bigint} cash What is not margin of an open position.
 * @property {Position[]} positions Newest first.
 * @property {Closed[]} history Newest first.
 */

/** @returns {Account} */
export const newAccount = () => ({ cash: START, positions: [], history: [] });

const up = (value, by) => (value + by - 1n) / by;
const least = (a, b) => (a < b ? a : b);

/**
 * The fee for taking liquidity, with 9 decimals: the venue's 0.045%, scaled by what the market's operator set.
 * @param {bigint} scale The operator's share, with 4 decimals.
 * @param {boolean} reduced Whether the market is in its growth mode, which takes nine tenths off.
 * @returns {bigint}
 */
export const feeRateOf = (scale, reduced) => up(450_000n * (scale < 10_000n ? scale + 10_000n : scale * 2n), reduced ? 100_000n : 10_000n);

/**
 * How much the first levels of a book can fill, in dollars.
 * @param {Level[]} levels
 */
export const depthOf = (levels) => levels.reduce((sum, l) => sum + l.px * l.sz, 0n) / TO_DOLLARS;

/** @param {Level[]} levels */
export const sharesOf = (levels) => levels.reduce((sum, l) => sum + l.sz, 0n);

/**
 * The fine levels, followed by what a coarser view of the same book holds beyond them. Its prices are rounded against whoever takes them.
 * @param {Level[]} fine
 * @param {Level[]} coarse
 * @returns {Level[]}
 */
export function deepen(fine, coarse) {
  let seen = sharesOf(fine);
  const beyond = [];
  for (const { px, sz } of coarse) {
    if (sz > seen) beyond.push({ px, sz: sz - seen });
    seen = sz > seen ? 0n : seen - sz;
  }
  return [...fine, ...beyond];
}

/**
 * The most shares that `dollars` pay for, level by level.
 * @param {Level[]} levels
 * @param {bigint} dollars
 * @param {number} decimals How finely the market divides a share.
 * @returns {bigint}
 */
function sharesFor(levels, dollars, decimals) {
  let left = dollars * TO_DOLLARS;
  let size = 0n;
  for (const { px, sz } of levels) {
    const taken = least(sz, left / px);
    size += taken;
    left -= taken * px;
    if (taken < sz) break;
  }
  return size - (size % 10n ** BigInt(PRICE - decimals));
}

/**
 * What `size` shares go for, level by level. null when the levels hold fewer.
 * @param {Level[]} levels
 * @param {bigint} size
 * @param {boolean} buying
 * @returns {bigint | null}
 */
export function fillOf(levels, size, buying) {
  let left = size;
  let value = 0n;
  for (const { px, sz } of levels) {
    const taken = least(sz, left);
    value += taken * px;
    left -= taken;
  }
  return left > 0n ? null : toDollars(value, buying);
}

const toDollars = (value, paying) => (paying ? up(value, TO_DOLLARS) : value / TO_DOLLARS);
const feeOn = (value, rate) => up(value * rate, 10n ** BigInt(FEE));

/**
 * The average price of `size` shares that went for `value`.
 * @param {bigint} value
 * @param {bigint} size
 */
export const priceOf = (value, size) => (value * TO_DOLLARS) / size;

/**
 * The most margin that leaves enough for the opening fee.
 * @param {bigint} cash
 * @param {bigint} leverage
 * @param {bigint} feeRate
 */
export const mostMargin = (cash, leverage, feeRate) => (cash * 10n ** BigInt(FEE)) / (10n ** BigInt(FEE) + leverage * feeRate);

/**
 * The mark price at which a position is liquidated: where what is left of its margin is half of what the
 * market's highest leverage would ask for. null when no price above zero does that.
 * @param {Pick<Position, "side" | "size" | "cost" | "margin" | "maxLeverage">} position
 * @returns {bigint | null}
 */
export function liquidationOf({ side, size, cost, margin, maxLeverage }) {
  const double = 2n * maxLeverage;
  if (side === "short") return ((cost + margin) * double * TO_DOLLARS) / ((double + 1n) * size);
  return cost > margin ? up((cost - margin) * double * TO_DOLLARS, (double - 1n) * size) : null;
}

/**
 * What a position would give back at a price, and what it has made after both fees. It can never lose more than its margin and its fees.
 * @param {Position} position
 * @param {bigint} value What its shares go for.
 */
function worthAt({ side, cost, margin, feeRate, fee }, value) {
  const gross = side === "long" ? value - cost : cost - value;
  const left = margin + gross - feeOn(value, feeRate);
  const back = left > 0n ? left : 0n;
  return { back, net: back - margin - fee };
}

/**
 * @param {Position} position
 * @param {bigint} mark
 */
export const worthOf = (position, mark) => worthAt(position, toDollars(position.size * mark, position.side === "short"));

/**
 * What closes a position at this price, if anything.
 * @param {Position} position
 * @param {bigint} price
 * @returns {Reason | null}
 */
export function triggeredAt(position, price) {
  const long = position.side === "long";
  const against = (level) => level !== null && (long ? price <= level : price >= level);
  const inFavour = (level) => level !== null && (long ? price >= level : price <= level);
  if (against(liquidationOf(position))) return "LIQUIDATED";
  if (against(position.stopLoss)) return "STOP_LOSS";
  return inFavour(position.takeProfit) ? "TAKE_PROFIT" : null;
}

/**
 * What closed a position while nobody was looking, read from candles. Where one candle reached both a loss and a profit, it was the loss.
 * @param {Position} position
 * @param {Array<{ t:number, o:bigint, h:bigint, l:bigint }>} candles
 * @returns {{ reason:Reason, price:bigint, at:number } | null}
 */
export function replay(position, candles) {
  const long = position.side === "long";
  for (const { t, o, h, l } of candles) {
    const atOpen = triggeredAt(position, o);
    if (atOpen) return { reason: atOpen, price: atOpen === "TAKE_PROFIT" ? position.takeProfit : o, at: t };
    const [worst, best] = long ? [l, h] : [h, l];
    const { stopLoss, takeProfit } = position;
    // The stop stands before the liquidation price, so the price came past it first.
    if (stopLoss !== null && (long ? worst <= stopLoss : worst >= stopLoss)) return { reason: "STOP_LOSS", price: stopLoss, at: t };
    if (triggeredAt(position, worst) === "LIQUIDATED") return { reason: "LIQUIDATED", price: liquidationOf(position), at: t };
    if (takeProfit !== null && triggeredAt(position, best) === "TAKE_PROFIT") return { reason: "TAKE_PROFIT", price: takeProfit, at: t };
  }
  return null;
}

/**
 * @typedef {object} Order
 * @property {string} symbol
 * @property {string} coin
 * @property {Side} side
 * @property {bigint} margin The most to put up.
 * @property {bigint} leverage
 * @property {bigint} maxLeverage
 * @property {bigint} feeRate
 * @property {number} sizeDecimals
 * @property {bigint | null} takeProfit
 * @property {bigint | null} stopLoss
 */

/**
 * Opens a position at what the book really offers. The same function makes the preview, so the two cannot differ.
 * @param {Account} account
 * @param {Order} order
 * @param {Level[]} levels The side of the book the order takes from.
 * @param {bigint} mark
 * @param {{ id:string, now:number }} stamp
 * @returns {{ account:Account, position:Position, problem:string | null }
 *   | { account:null, position:null, problem:string }}
 *   `position` is there whenever it can be shown. With a `problem` it must not be opened.
 */
export function openOn(account, order, levels, mark, { id, now }) {
  const { symbol, coin, side, leverage, maxLeverage, feeRate, takeProfit, stopLoss } = order;
  const refuse = (problem) => ({ account: null, position: null, problem });
  const long = side === "long";
  const size = sharesFor(levels, order.margin * leverage, order.sizeDecimals);
  const cost = size > 0n ? fillOf(levels, size, long) : 0n;
  if (cost < SMALLEST) return refuse("The smallest position is 10 dollars. Raise the margin or the leverage.");

  const margin = up(cost, leverage);
  const fee = feeOn(cost, feeRate);
  const position = { id, symbol, coin, side, size, cost, margin, leverage, maxLeverage, feeRate, fee, takeProfit, stopLoss, openedAt: now, checkedAt: now };
  return { account: { ...account, cash: account.cash - margin - fee, positions: [position, ...account.positions] }, position, problem: problemWith(account, position, mark) };
}

/**
 * @param {Account} account
 * @param {Position} position
 * @param {bigint} mark
 * @returns {string | null}
 */
function problemWith({ cash, positions }, position, mark) {
  const { side, margin, fee, takeProfit, stopLoss } = position;
  const long = side === "long";
  const liquidation = liquidationOf(position);
  const [gain, loss] = long ? ["above", "below"] : ["below", "above"];
  const beyond = (a, b) => (long ? a > b : a < b);
  if (margin + fee > cash) return "That is more than the practice dollars you have free.";
  if (positions.length >= MOST_POSITIONS) return `You have ${MOST_POSITIONS} positions open. Close one first.`;
  if (takeProfit !== null && !beyond(takeProfit, mark)) return `Take profit has to be ${gain} the price now for a ${side}.`;
  if (stopLoss !== null && !beyond(mark, stopLoss)) return `Stop loss has to be ${loss} the price now for a ${side}.`;
  if (stopLoss !== null && liquidation !== null && !beyond(stopLoss, liquidation)) return "That stop loss is past the liquidation price. Bring it closer.";
  return triggeredAt(position, mark) === "LIQUIDATED" ? "The book is too thin: this would be liquidated at once. Lower the leverage." : null;
}

/**
 * Closes a position. A liquidated one gives nothing back.
 * @param {Account} account
 * @param {string} id
 * @param {{ value:bigint, reason:Reason, at:number }} exit `value` is what the shares went for.
 * @returns {Account} The same account when there is no such position any more.
 */
export function closeOn(account, id, { value, reason, at }) {
  const position = account.positions.find((p) => p.id === id);
  if (!position) return account;
  const { symbol, side, size, cost, leverage, margin, fee, openedAt } = position;
  const { back, net } = reason === "LIQUIDATED" ? { back: 0n, net: -margin - fee } : worthAt(position, value);
  const closed = { id, symbol, side, size, leverage, margin, entry: priceOf(cost, size), exit: priceOf(value, size), net, reason, openedAt, closedAt: at };
  return {
    cash: account.cash + back,
    positions: account.positions.filter((p) => p !== position),
    history: [closed, ...account.history].slice(0, MOST_HISTORY),
  };
}

/**
 * What the shares of a position go for at one price.
 * @param {Position} position
 * @param {bigint} price
 */
export const valueAt = ({ side, size }, price) => toDollars(size * price, side === "short");

/**
 * The account with every position at its mark price. null while the mark price of one is not known.
 * @param {Account} account
 * @param {(position:Position) => bigint | null} markOf
 * @returns {bigint | null}
 */
export function equityOf({ cash, positions }, markOf) {
  let sum = cash;
  for (const p of positions) {
    const mark = markOf(p);
    if (mark === null) return null;
    sum += worthOf(p, mark).back;
  }
  return sum;
}

/* ------------------------------------------------------------- stored */

const isAmount = (v) => typeof v === "bigint" && v >= 0n;
const isCount = (v) => typeof v === "bigint" && v > 0n;
const isText = (v) => typeof v === "string" && v !== "";
const isSide = (v) => v === "long" || v === "short";
const isTime = (v) => Number.isSafeInteger(v) && v > 0;
const isLevel = (v) => v === null || isCount(v);

const POSITION = { id: isText, symbol: isText, coin: isText, side: isSide, size: isCount, cost: isCount, margin: isCount, leverage: isCount, maxLeverage: isCount };
Object.assign(POSITION, { feeRate: isAmount, fee: isAmount, takeProfit: isLevel, stopLoss: isLevel, openedAt: isTime, checkedAt: isTime });
const CLOSED = { id: isText, symbol: isText, side: isSide, size: isCount, leverage: isCount, margin: isCount, entry: isAmount, exit: isAmount };
Object.assign(CLOSED, { net: (v) => typeof v === "bigint", reason: (v) => ["CLOSED", "TAKE_PROFIT", "STOP_LOSS", "LIQUIDATED"].includes(v), openedAt: isTime, closedAt: isTime });

const fits = (shape) => (v) => v !== null && typeof v === "object" && Object.entries(shape).every(([name, is]) => is(v[name]));

/**
 * JSON has no bigint, so one is written as its digits and an n.
 * @param {Account} account
 */
export const writeAccount = (account) => JSON.stringify(account, (_, v) => (typeof v === "bigint" ? `${v}n` : v));

/**
 * @param {string | null} text
 * @returns {Account | null} null when there is none, or when it cannot be read.
 */
export function readAccount(text) {
  try {
    const account = JSON.parse(text, (_, v) => (typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
    const whole = isAmount(account.cash) && account.positions.every(fits(POSITION)) && account.history.every(fits(CLOSED));
    return whole ? { cash: account.cash, positions: account.positions, history: account.history } : null;
  } catch {
    return null;
  }
}
