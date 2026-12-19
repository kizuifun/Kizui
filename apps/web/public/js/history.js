import { followChain, followHistory, followSpreads, symbolsOf } from "./api.js";
import { priceLine, spreadLine } from "./chart.js";
import { fill, h } from "./dom.js";
import { bps, count, usd } from "./format.js";
import { asOf, button, choice, dataRows, empty, failed, loading, select, stockLogo, stockOptions } from "./parts.js";

/** @import { History } from "./api.js" */

const DAYS = [
  ["1", "1 day"],
  ["7", "7 days"],
  ["30", "30 days"],
];
const WINDOW = { 1: "day", 7: "7 days", 30: "30 days" };

/** @param {History["summary"]} summary */
function longestRun({ longestProfitableRunMinutes: minutes }) {
  if (minutes === null) return "none";
  if (minutes === "0") return "one snapshot";
  const m = BigInt(minutes);
  return m < 60n ? `${m} min` : m % 60n === 0n ? `${m / 60n} h` : `${m / 60n} h ${m % 60n} min`;
}

const main = document.querySelector("main");
const body = main.querySelector(".window-body");
// The Worker writes the stock of the address into the page.
const symbol = main.dataset.history || null;
const name = symbol ? `${symbol} history` : "History";

const title = main.querySelector("h1");
if (symbol) {
  title.className = "with-logo";
  title.replaceChildren(stockLogo(symbol), name);
}

let days = "7";
let spreads;
let chain;
let history;
let reading;
const prices = priceLine(draw);
const gaps = spreadLine(draw);

function choose(next) {
  days = next;
  reading?.stop();
  reading = followHistory({ symbol, days }, (answer) => {
    history = answer;
    draw();
  });
}

function series() {
  const { data, error } = history;
  const retry = () => reading.retry();
  const again = button("Check again", { onclick: retry });
  if (data && data.summary.snapshots !== "0") {
    const { summary } = data;
    const total = count(summary.snapshots);
    return h(
      "div",
      { class: "stack", key: "series" },
      h("h2", { class: "chart-title" }, "Price per share"),
      prices(data, retry),
      h("h2", { class: "chart-title" }, "Net spread"),
      gaps(data),
      dataRows([
        ["Profitable snapshots", summary.profitableSnapshots === "0" ? `none of ${total}` : `${count(summary.profitableSnapshots)} of ${total}`],
        ["Best net spread", bps(summary.bestNetSpreadBps) ?? "none read"],
        ["Longest profitable run", longestRun(summary)],
      ]),
      h("p", { class: "dim" }, `Each snapshot is for buying ${usd(data.usdSize)}. A missing snapshot ends a run.`),
      asOf(history),
    );
  }
  if (data) {
    return empty(`No snapshot of ${symbol} was stored in the last ${WINDOW[days]}.`, days === "30" ? again : button("Look back 30 days", { onclick: () => choose("30") }));
  }
  if (error?.code === "UNKNOWN_SYMBOL" && chain?.data) {
    return empty(
      chain.data.newestSnapshot === null
        ? "The snapshot worker has not run yet, so there is no history for any stock."
        : `No snapshot has ever included ${symbol}, so there is no history to draw.`,
      again,
    );
  }
  if (error && !(error.code === "UNKNOWN_SYMBOL" && (!chain || chain.loading))) return failed("The history did not load", error.message, retry);
  return loading(`the history of ${symbol}`, 6);
}

function draw() {
  if (!spreads || (symbol && !history)) return;
  const symbols = spreads.data && symbolsOf(spreads.data);
  fill(
    body,
    h(
      "div",
      { class: "controls", key: "controls" },
      select({
        id: "stock",
        label: "Stock",
        value: symbol ?? "",
        disabled: !symbols,
        options: stockOptions(symbol, symbols, symbols ? "Choose a stock" : spreads.error ? "No stocks loaded" : "Loading stocks"),
        onChange(next) {
          if (next) location.assign(`/history/${encodeURIComponent(next)}`);
        },
      }),
      symbol && choice({ id: "window", label: "Window", options: DAYS, value: days, onChange: choose }),
    ),
    symbol ? series() : spreads.error && !spreads.data && failed("The stock list did not load", spreads.error.message, () => stocks.retry()),
  );
}

if (symbol) choose(days);
followChain((answer) => {
  chain = answer;
  draw();
});
const stocks = followSpreads((answer) => {
  spreads = answer;
  draw();
});
