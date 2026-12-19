import { parseFixed } from "@kizui/sdk/format.js";
import { followRoute, followSpreads, symbolsOf } from "./api.js";
import { priceChart } from "./chart.js";
import { fill, h, stay } from "./dom.js";
import { asOf, choice, failed, field, loading, select, stockOptions } from "./parts.js";
import { poolTable, routerCall, routeVerdict } from "./route.js";
import { makeTrade } from "./trade.js";
import { followWallet } from "./wallet.js";

const MIN_SIZE_E6 = 10_000_000n;
const MAX_SIZE_E6 = 500_000_000_000n;
/** Long enough to finish typing a number. */
const SETTLE_MS = 400;

/**
 * @param {string} text
 * @returns {string | undefined}
 */
function sizeProblem(text) {
  const size = parseFixed(text, 6);
  if (size === null) return "Enter a plain number, such as 2500.";
  if (size < MIN_SIZE_E6) return "The smallest size is 10 dollars.";
  if (size > MAX_SIZE_E6) return "The largest size is 500000 dollars.";
  return undefined;
}

/**
 * @param {string} text
 * @returns {string | undefined}
 */
function slippageProblem(text) {
  const bps = /^\d{1,5}$/.test(text) ? BigInt(text) : 0n;
  return bps >= 1n && bps <= 1000n ? undefined : "Enter a whole number from 1 to 1000.";
}

const controls = document.querySelector("form.controls");
const output = controls.nextElementSibling;
controls.onsubmit = (e) => e.preventDefault();

const asked = new URLSearchParams(location.search);
let chosen = asked.get("symbol")?.slice(0, 40).toUpperCase() || null;
let side = asked.get("side") === "sell" ? "sell" : "buy";
let size = "2500";
let slippage = "50";

let spreads;
/** The request the form stands for, and the one that was sent. While they differ, the last answer is not about what is on the form. */
let wanted = null;
let sent = null;
let quote = null;
let reading = null;
let timer;
let chart = null;
const trade = makeTrade(() => draw());

const symbolNow = () => chosen ?? spreads.data?.stocks[0]?.symbol ?? null;

/** Asks for what is on the form, once it has stood there for a moment. */
function settle() {
  const symbol = symbolNow();
  const next = symbol === null || sizeProblem(size) || slippageProblem(slippage) ? null : JSON.stringify({ symbol, usdSize: size, side, slippageBps: slippage });
  if (next === wanted) return;
  const first = wanted === null && sent === null;
  wanted = next;
  clearTimeout(timer);
  if (first) send();
  else timer = setTimeout(send, SETTLE_MS);
}

function send() {
  if (wanted === sent) return;
  reading?.stop();
  reading = null;
  quote = null;
  sent = wanted;
  if (sent !== null) {
    reading = followRoute(JSON.parse(sent), (answer) => {
      quote = answer;
      draw();
    });
  } else draw();
}

function draw() {
  const symbol = symbolNow();
  const symbols = spreads.data && symbolsOf(spreads.data);
  const [badSize, badSlippage] = [sizeProblem(size), slippageProblem(slippage)];
  const current = wanted === sent ? (quote?.data ?? null) : null;
  const change = (apply) => (value) => {
    apply(value);
    settle();
    draw();
  };

  fill(
    controls,
    select({
      id: "stock",
      label: "Stock",
      value: symbol ?? "",
      disabled: !symbols,
      options: stockOptions(symbol, symbols, spreads.error ? "No stocks loaded" : "Loading stocks"),
      onChange: change((value) => {
        chosen = value;
      }),
    }),
    field({
      id: "size",
      label: "Size in US dollars",
      figures: true,
      value: size,
      onInput: change((value) => {
        size = value.trim();
      }),
      hint: "From 10 to 500000",
      error: badSize,
    }),
    choice({
      id: "side",
      label: "Side",
      value: side,
      onChange: change((value) => {
        side = value;
      }),
      options: [
        ["buy", "Buy"],
        ["sell", "Sell"],
      ],
    }),
    field({
      id: "slippage",
      label: "Slippage in basis points",
      figures: true,
      value: slippage,
      onInput: change((value) => {
        slippage = value.trim();
      }),
      hint: "50 is half a percent",
      error: badSlippage,
    }),
  );

  if (chart && chart.symbol !== symbol) {
    chart.stop();
    chart = null;
  }
  if (symbol !== null) chart ??= priceChart(symbol);

  fill(
    output,
    trade.progressPanel(),
    h(
      "div",
      { "aria-live": "polite", key: "answer" },
      current
        ? trade.execute(current)
        : symbol === null && spreads.error
          ? failed("The stock list did not load", spreads.error.message, () => stocks.retry())
          : badSize || badSlippage
            ? h("p", { class: "dim" }, "Fix the field marked above to get a quote.")
            : quote?.error && wanted === sent
              ? failed("The quote did not load", quote.error.message, () => reading.retry())
              : loading("the quote", 5),
    ),
    chart && stay(chart.el),
    current && [routeVerdict(current), poolTable(current), asOf(quote), routerCall(current)],
  );
}

const stocks = followSpreads((answer) => {
  spreads = answer;
  settle();
  draw();
});
followWallet(() => draw());
