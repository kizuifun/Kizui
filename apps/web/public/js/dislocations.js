import { followSpreads, isCopy } from "./api.js";
import { fill, h } from "./dom.js";
import { amount, bps, exact, feeTier, usd } from "./format.js";
import { num } from "./motion.js";
import { asOf, button, choice, empty, failed, loading, none, select, stockLogo, table, verdictBadge } from "./parts.js";
import { opensRoute } from "./route.js";
import { FILTERS, NOTHING } from "./verdict.js";

/** @import { Stock } from "./api.js" */

const RANK = { PROFITABLE: 0n, MARGINAL: 1n, NOT_PROFITABLE: 2n, UNPRICED: 3n };

/** @type {Record<string, { head:string, of:(s:Stock) => bigint | string | null }>} */
const KEYS = {
  symbol: { head: "Stock", of: (s) => s.symbol },
  wall: { head: "Wall Street", of: (s) => exact(s.wallStPrice) },
  net: { head: "Net price", of: (s) => exact(s.netPricePerShare) },
  spread: { head: "Net spread", of: (s) => exact(s.netSpreadBps) },
  trip: { head: "Round trip", of: (s) => exact(s.roundTripUsd) },
  fee: { head: "Fee tier", of: (s) => BigInt(s.bestFeeTier) },
  multiplier: { head: "Multiplier", of: (s) => exact(s.uiMultiplier) },
  verdict: { head: "Verdict", of: (s) => RANK[s.verdict] },
};

/**
 * Whatever has no value goes last, in both directions.
 * @param {Stock[]} stocks
 * @param {string} key
 * @param {boolean} down
 * @returns {Stock[]}
 */
function sorted(stocks, key, down) {
  const { of } = KEYS[key];
  return [...stocks].sort((a, b) => {
    const [x, y] = [of(a), of(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * (down ? -1 : 1);
  });
}

const body = document.querySelector(".window-body");
let filter = "ALL";
let sort = { key: "spread", down: false };
let answer;

const show = (next) => {
  filter = next;
  draw();
};
const sortBy = (key, down) => {
  sort = { key, down };
  draw();
};

function draw() {
  const { data, error } = answer;
  if (!data) {
    fill(body, error ? failed("The spreads did not load", error.message, () => reading.retry()) : loading("spreads", 10));
    return;
  }

  const { key, down } = sort;
  const rows = sorted(filter === "ALL" ? data.stocks : data.stocks.filter((s) => s.verdict === filter), key, down);
  const column = (k, cell, numeric) => ({
    head: KEYS[k].head,
    onSort: () => sortBy(k, k === key ? !down : false),
    sorted: k === key ? (down ? "descending" : "ascending") : null,
    cell,
    numeric,
  });
  const columns = [
    column("symbol", (s) =>
      h("a", { class: "with-logo", href: `/desk?symbol=${encodeURIComponent(s.symbol)}`, onclick: opensRoute(s.symbol) }, stockLogo(s.symbol, isCopy(s, data)), s.symbol),
    ),
    column("wall", (s) => usd(s.wallStPrice) ?? none("no price"), 10),
    column("net", (s) => usd(s.netPricePerShare) ?? none("no price"), 10),
    column("spread", (s) => (s.netSpreadBps === null ? none("no spread") : num({ value: BigInt(s.netSpreadBps), text: bps(s.netSpreadBps), better: "down", width: 12 })), 12),
    column("trip", (s) => usd(s.roundTripUsd, 2, true) ?? none("no way out"), 10),
    column("fee", (s) => feeTier(s.bestFeeTier), 6),
    column("multiplier", (s) => amount(s.uiMultiplier, 6) ?? none("unread"), 8),
    column("verdict", (s) => verdictBadge(s.verdict)),
  ];

  fill(
    body,
    h(
      "div",
      { class: "stack", key: "spreads" },
      h(
        "div",
        { class: "controls filters" },
        choice({ id: "show", label: "Show", options: FILTERS, value: filter, onChange: show }),
        h(
          "div",
          { class: "sort-by" },
          select({
            id: "sort",
            label: "Sort by",
            value: key,
            options: Object.entries(KEYS).map(([value, { head }]) => ({ value, text: head })),
            onChange: (next) => sortBy(next, false),
          }),
          button(down ? "Highest first" : "Lowest first", { onclick: () => sortBy(key, !down) }),
        ),
      ),
      rows.length > 0
        ? table({ caption: `Buying ${usd(data.usdSize)} of each stock through its best pool.`, columns, rows, keyOf: (s) => s.token })
        : empty(filter === "ALL" ? "No stock could be quoted at this size." : NOTHING[filter], button("Show all stocks", { onclick: () => show("ALL") })),
      data.unquoted.length > 0 &&
        h("p", { class: "dim", key: "unquoted" }, `Tracked, but with no pool the router can use at this size: ${data.unquoted.map((s) => s.symbol).join(", ")}.`),
      asOf(answer),
    ),
  );
}

const reading = followSpreads((next) => {
  answer = next;
  draw();
});
