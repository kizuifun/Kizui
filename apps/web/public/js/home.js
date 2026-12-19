import { followChain, followSpreads } from "./api.js";
import { makeBall } from "./ball.js";
import { startBoard } from "./board.js";
import { fill, h, stay } from "./dom.js";
import { count, gasUsd, newYork, usd } from "./format.js";
import { asOf, failed, loading, SESSION } from "./parts.js";
import { liftSplash } from "./splash.js";
import { makeTape } from "./tape.js";

/** @import { Answer, Spreads } from "./api.js" */

const splash = document.querySelector(".splash");
if (splash) void liftSplash(splash, document.querySelector(".opening"));

const board = document.querySelector(".board-section");
startBoard(board.querySelector(".window"), board);

const strip = document.querySelector(".strip");
const brand = strip.firstElementChild;
const [logo, name] = brand.children;
followChain(({ data }) => fill(brand, stay(logo), stay(name), data && h("span", { class: "dim" }, `Block ${count(data.blockNumber)}`)));

const ring = document.querySelector("#ring");
const [title, lead] = ring.children;
const tape = document.querySelector("#tape");
let ball = null;
let strips = null;

/** @param {Spreads} data */
const tiles = (data) =>
  h(
    "dl",
    { class: "tiles", key: "tiles" },
    [
      ["Stocks tracked", count(data.stocksTracked)],
      ["Profitable", data.profitableCount === 0 ? "None" : count(data.profitableCount)],
      ["Pools scanned", count(data.poolsScanned), "secondary"],
      ["Gas for one swap, median", gasUsd(data.medianSwapGasUsd) ?? "Unavailable", "secondary"],
    ].map(([what, value, className]) => h("div", { class: className }, h("dt", null, what), h("dd", null, value))),
  );

const reading = followSpreads((/** @type {Answer<Spreads>} */ answer) => {
  const { data, meta, error } = answer;
  fill(strip, stay(brand), meta?.equityAt && meta.equitySession && h("span", { class: "dim" }, `Wall Street, ${newYork(meta.equityAt)} New York, ${SESSION[meta.equitySession]}`));

  if (!data) {
    const retry = () => reading.retry();
    fill(ring, stay(title), stay(lead), error ? failed("The stocks did not load", error.message, retry) : loading("every stock", 5));
    fill(tape, error ? failed("The spreads did not load", error.message, retry) : loading("spreads", 2));
    return;
  }
  ball ??= makeBall();
  strips ??= makeTape();
  ball.draw(data);
  strips.draw(data);
  fill(ring, stay(title), stay(lead), ball.el.map(stay));
  fill(tape, tiles(data), strips.el.map(stay), h("p", { class: "dim", key: "size" }, `Each spread is for buying ${usd(data.usdSize)} of the stock.`), asOf(answer));
});
