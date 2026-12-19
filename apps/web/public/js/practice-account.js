import { candlesBetween, readLevels } from "./futures.js";
import { closeOn, depthOf, fillOf, newAccount, openOn, readAccount, replay, sharesOf, triggeredAt, valueAt, writeAccount } from "./practice-rules.js";

/**
 * @import { Market } from "./futures.js"
 * @import { Account, Order, Position, Reason } from "./practice-rules.js"
 */

/*
 * The practice account of this browser. It lives in local storage and is read
 * again before every change, so that two open tabs cannot undo each other.
 */

const KEY = "kizui:practice";
/** After a longer silence than this, the time in between is looked up in the candles. */
const AWAY_MS = 120_000;
const RETRY_MS = 30_000;

/** @param {() => void} changed */
export function practiceAccount(changed) {
  /** Used instead while the browser does not let the page store anything. */
  let inMemory = null;
  /** Positions that something is being done about, with what that is. */
  const busy = new Map();
  /** When to try again what failed. */
  const waiting = new Map();

  /** @returns {Account} */
  const read = () => {
    if (inMemory) return inMemory;
    try {
      return readAccount(localStorage.getItem(KEY)) ?? newAccount();
    } catch {
      return (inMemory = newAccount());
    }
  };

  /** @param {Account} account */
  const write = (account) => {
    if (inMemory) inMemory = account;
    else {
      try {
        localStorage.setItem(KEY, writeAccount(account));
      } catch {
        inMemory = account;
      }
    }
    changed();
  };

  /**
   * Notes up to when nothing closed these positions.
   * @param {string[]} ids
   * @param {number} at
   */
  const seen = (ids, at) => {
    const account = read();
    write({ ...account, positions: account.positions.map((p) => (ids.includes(p.id) ? { ...p, checkedAt: at } : p)) });
  };

  /**
   * Sells what a long holds, or buys back what a short owes, from the book as it stands.
   * @param {Position} position
   * @param {Reason} reason
   */
  async function fillAndClose({ id, coin, side, size }, reason) {
    const long = side === "long";
    const levels = await readLevels(coin, long ? "bids" : "asks", (l) => sharesOf(l) >= size);
    write(closeOn(read(), id, { value: fillOf(levels, size, !long), reason, at: Date.now() }));
  }

  /** @param {Position} position */
  async function catchUp(position) {
    const now = Date.now();
    const hit = replay(position, await candlesBetween(position.coin, position.checkedAt, now));
    if (hit) write(closeOn(read(), position.id, { value: valueAt(position, hit.price), reason: hit.reason, at: hit.at }));
    else seen([position.id], now);
  }

  /**
   * One thing at a time for each position.
   * @param {string} id
   * @param {string} doing
   * @param {() => Promise<void>} work
   */
  async function only(id, doing, work) {
    if (busy.has(id)) return;
    busy.set(id, doing);
    changed();
    try {
      await work();
      waiting.delete(id);
    } finally {
      busy.delete(id);
      changed();
    }
  }

  addEventListener("storage", (e) => e.key === KEY && changed());

  return {
    read,
    busy,
    /** Whether what is done here will still be there after the page is closed. */
    kept: () => inMemory === null,

    /**
     * @param {Order} order
     * @param {() => bigint} markNow
     * @returns {Promise<string | null>} What was wrong, or null when it was opened.
     */
    async open(order, markNow) {
      const dollars = order.margin * order.leverage;
      const levels = await readLevels(order.coin, order.side === "long" ? "asks" : "bids", (l) => depthOf(l) >= dollars);
      const { account, problem } = openOn(read(), order, levels, markNow(), { id: crypto.randomUUID(), now: Date.now() });
      if (problem === null) write(account);
      return problem;
    },

    /** @param {string} id */
    close: (id) =>
      only(id, "Closing", async () => {
        const position = read().positions.find((p) => p.id === id);
        if (position) await fillAndClose(position, "CLOSED");
      }),

    /**
     * Closes whatever the newest mark prices have set off.
     * @param {Market[]} markets
     */
    check(markets) {
      const now = Date.now();
      const quiet = [];
      for (const position of read().positions) {
        const { id, coin, checkedAt } = position;
        if (busy.has(id) || (waiting.get(id) ?? 0) > now) continue;
        const failed = () => void waiting.set(id, now + RETRY_MS);
        if (now - checkedAt > AWAY_MS) {
          only(id, "Checking the time you were away", () => catchUp(position)).catch(failed);
          continue;
        }
        const mark = markets.find((m) => m.coin === coin)?.mark;
        if (mark === undefined) continue;
        const reason = triggeredAt(position, mark);
        if (reason === null) quiet.push(id);
        else if (reason === "LIQUIDATED") write(closeOn(read(), id, { value: valueAt(position, mark), reason, at: now }));
        else only(id, "Closing", () => fillAndClose(position, reason)).catch(failed);
      }
      if (quiet.length > 0) seen(quiet, now);
    },

    startOver: () => write(newAccount()),
  };
}
