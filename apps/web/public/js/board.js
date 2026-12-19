import { followSpreads, isCopy } from "./api.js";
import { priceChart } from "./chart.js";
import { fill, h, stay } from "./dom.js";
import { amount, bps, count, feeTier, usd } from "./format.js";
import { num } from "./motion.js";
import { asOf, dataRows, failed, loading, none, stockLogo, tradeLinks, verdictBadge } from "./parts.js";
import { FILTERS, NOTHING, VERDICTS } from "./verdict.js";

/** @import { Spreads, Stock } from "./api.js" */

/**
 * Every stock in one window: the verdicts on the left, the stocks in the middle, the chosen one on the right.
 * @param {HTMLElement} frame The window.
 * @param {HTMLElement} section What it stands in. A line on where the figures come from goes below the window.
 */
export function startBoard(frame, section) {
  const around = section.firstElementChild;
  const titlebar = frame.querySelector(".titlebar");
  let filter = "ALL";
  let chosen = null;
  let chart = null;
  let answer;

  function draw() {
    const { data, error } = answer;
    fill(
      frame,
      stay(titlebar),
      data
        ? board(data)
        : h("div", { class: "window-body", key: "waiting" }, error ? failed("The spreads did not load", error.message, () => reading.retry()) : loading("spreads", 8)),
    );
    fill(section, stay(around), asOf(answer));
  }

  /** @param {Spreads} data */
  function board(data) {
    const of = (f) => (f === "ALL" ? data.stocks : data.stocks.filter((s) => s.verdict === f));
    const listed = of(filter);
    // A refresh keeps the choice, unless that stock has left the list.
    const stock = listed.find((s) => s.token === chosen) ?? listed[0];
    if (chart && chart.symbol !== stock?.symbol) {
      chart.stop();
      chart = null;
    }
    if (stock) chart ??= priceChart(stock.symbol);
    return h(
      "div",
      { class: "board", key: "board" },
      h(
        "div",
        { class: "board-side" },
        h("a", { class: "btn primary", href: "/desk" }, "Open the desk"),
        h(
          "div",
          { class: "board-filters", role: "group", "aria-label": "Show" },
          FILTERS.map(([f, name]) =>
            h("button", { type: "button", "aria-pressed": String(f === filter), onclick: () => show(f) }, `${name} `, h("span", { class: "figure" }, count(of(f).length))),
          ),
        ),
      ),
      h(
        "div",
        { class: "board-list" },
        listed.length > 0
          ? h(
              "ul",
              null,
              listed.map((s) => h("li", { key: s.token }, row(s, isCopy(s, data), s === stock))),
            )
          : h("p", null, filter === "ALL" ? "No stock could be quoted at this size." : NOTHING[filter]),
      ),
      h("div", { class: "board-reader" }, stock && reader(stock, data.usdSize)),
    );
  }

  function show(next) {
    filter = next;
    draw();
  }

  function choose(token) {
    chosen = token;
    draw();
  }

  /**
   * @param {Stock} stock
   * @param {boolean} copy
   * @param {boolean} pressed
   */
  const row = (stock, copy, pressed) =>
    h(
      "button",
      { type: "button", "aria-pressed": String(pressed), onclick: () => choose(stock.token) },
      h("span", { class: "with-logo" }, stockLogo(stock.symbol, copy), h("strong", null, stock.symbol)),
      stock.netSpreadBps === null ? none("no spread") : num({ value: BigInt(stock.netSpreadBps), text: bps(stock.netSpreadBps), better: "down", width: 12 }),
      h("small", null, `Net price ${usd(stock.netPricePerShare) ?? "unknown"}`),
      h("small", null, VERDICTS[stock.verdict].word),
    );

  /**
   * @param {Stock} stock
   * @param {string} size
   */
  const reader = (stock, size) => [
    h("div", { class: "board-head" }, h("h3", null, "Price"), verdictBadge(stock.verdict)),
    stay(chart.el),
    tradeLinks(stock.symbol),
    h("p", { class: "panel" }, VERDICTS[stock.verdict].sentence),
    dataRows([
      ["Net spread", bps(stock.netSpreadBps) ?? none("no spread")],
      ["Net price per share", usd(stock.netPricePerShare) ?? none("no price")],
      ["Wall Street", usd(stock.wallStPrice) ?? none("no price")],
      ["Left after selling straight back", usd(stock.roundTripUsd, 2, true) ?? none("no way out")],
      ["Fee tier", feeTier(stock.bestFeeTier)],
      ["Multiplier", amount(stock.uiMultiplier, 6) ?? none("unread")],
    ]),
    h("p", { class: "dim" }, `Buying ${usd(size)} through its best pool.`),
  ];

  const reading = followSpreads((next) => {
    answer = next;
    draw();
  });
}
