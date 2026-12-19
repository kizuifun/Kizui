import { formatFixed } from "@kizui/sdk/format.js";
import { followChain } from "./api.js";
import { fill, h } from "./dom.js";
import { num } from "./motion.js";
import { button, dataRows, failed, loading, panel } from "./parts.js";

/* The parts of the style guide that answer. Everything else on it is plain HTML. */

/** @param {string} title */
const specimen = (title) => [...document.querySelectorAll(".guide h2")].find((heading) => heading.textContent === title).nextElementSibling;

const background = specimen("Lattice");
const lattice = background.querySelector("canvas");
background.querySelector("button").onclick = (e) => {
  const still = lattice.toggleAttribute("data-still");
  e.currentTarget.textContent = still ? "Let it move" : "Hold it still";
  background.querySelector("p").textContent = still
    ? "Still, as on every page with live prices: drawn once, no pulses, no answer to the pointer."
    : "Moving, as on pages without live prices: a pulse sets off every 1.2 seconds, and lines brighten near the pointer.";
};

/**
 * Made up. Prices in cents, spreads in basis points.
 * @type {Array<[cents:bigint, spread:bigint]>}
 */
const FRAMES = [
  [9_999n, -1n],
  [10_000n, 0n],
  [10_125n, 125n],
  [9_840n, -160n],
];
const numbers = specimen("Live numbers");
let at = 0;
function drawNumbers() {
  const [cents, spread] = FRAMES[at % FRAMES.length];
  fill(
    numbers,
    panel(
      "Sample numbers, not prices",
      dataRows([
        ["Net price", num({ value: cents, text: formatFixed(cents, 2, { prefix: "$", padFraction: true }), better: "down", width: 8 })],
        ["Net spread", num({ value: spread, text: formatFixed(spread, 0, { signed: true, suffix: " bps" }), better: "down", width: 10 })],
      ]),
    ),
    h(
      "div",
      { class: "line" },
      button("Change the numbers", {
        onclick() {
          at += 1;
          drawNumbers();
        },
      }),
    ),
  );
}
drawNumbers();

const [failure, request] = [...specimen("Loading, empty, error").firstElementChild.children].slice(-2).map((el) => {
  const place = h("div", { style: "display: contents" });
  el.replaceWith(place);
  return place;
});

function drawFailure(tried) {
  fill(
    failure,
    failed(
      "Spreads did not load",
      tried
        ? "The chain RPC is still not answering. This sample always fails; the live request beside it does not have to."
        : "The chain RPC is not answering right now.",
      () => drawFailure(true),
      "Error",
    ),
  );
}
drawFailure(false);

// A real request, so that loading, failure and retry are the real ones.
const reading = followChain(({ data, error }) =>
  fill(
    request,
    error
      ? failed("Chain status did not load", error.message, () => reading.retry(), "Live request")
      : data
        ? panel(
            "Live request",
            dataRows([
              ["Block", data.blockNumber],
              ["RPC", data.rpc],
            ]),
          )
        : loading("chain status", 2, "Live request"),
  ),
);
