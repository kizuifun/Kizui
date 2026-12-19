import { isCopy } from "./api.js";
import { fill, h } from "./dom.js";
import { bps } from "./format.js";
import { withCalm } from "./frame.js";
import { num } from "./motion.js";
import { button, none, stockLogo, verdictBadge } from "./parts.js";
import { opensRoute } from "./route.js";

/** @import { Spreads, Stock } from "./api.js" */

const EVERY_MS = 2_400;
/** As many as are ever in view. They repeat after the last, so that the strip can run on into the first. */
const IN_VIEW = 4;

/**
 * @param {Stock} stock
 * @param {boolean} copy
 * @param {boolean} [repeat]
 */
const item = (stock, copy, repeat = false) =>
  h(
    "li",
    { key: repeat ? `again ${stock.token}` : stock.token, "aria-hidden": repeat ? "true" : null },
    h(
      "a",
      { href: `/desk?symbol=${encodeURIComponent(stock.symbol)}`, tabindex: repeat ? "-1" : null, onclick: opensRoute(stock.symbol) },
      h("span", { class: "with-logo" }, stockLogo(stock.symbol, copy), h("span", { class: "ticker" }, stock.symbol)),
      stock.netSpreadBps === null ? none("no spread") : num({ value: BigInt(stock.netSpreadBps), text: bps(stock.netSpreadBps), better: "down", width: 12 }),
      verdictBadge(stock.verdict),
    ),
  );

/**
 * Every stock, one step at a time. With reduced motion it stands still and is scrolled by hand.
 * @returns {{ el:HTMLElement[], draw:(spreads:Spreads) => void }} `draw` is called with every new answer.
 */
export function makeTape() {
  const list = h("ul");
  const tape = h("div", { class: "tape" }, list);
  const tools = h("div", { class: "line" });
  for (const el of [tape, tools]) el.own = true;
  let count = 0;
  let at = 0;
  let calm = true;
  let paused = false;
  let held = false;
  let timer;

  const byHand = () => calm || count <= IN_VIEW;

  function go(i, jump = false) {
    at = i;
    list.classList.toggle("jump", jump);
    list.style.setProperty("--i", i);
  }

  function settle() {
    const still = byHand();
    tape.classList.toggle("by-hand", still);
    for (const [name, value] of [
      ["tabindex", "0"],
      ["role", "region"],
      ["aria-label", "Every stock"],
    ]) {
      if (still) tape.setAttribute(name, value);
      else tape.removeAttribute(name);
    }
    if (still) go(0, true);
    tools.hidden = still;
    fill(
      tools,
      button(paused ? "Run the tape" : "Pause the tape", {
        onclick() {
          paused = !paused;
          settle();
        },
      }),
    );
    clearInterval(timer);
    if (still || paused || held) return;
    timer = setInterval(() => {
      if (!document.hidden) go(at + 1);
    }, EVERY_MS);
  }

  list.addEventListener("transitionend", (e) => {
    // On the repeats of the first few: step back to the real ones, unseen.
    if (e.target === list && at >= count) go(0, true);
  });
  const hold = (now) => {
    held = now;
    settle();
  };
  tape.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "touch") hold(true);
  });
  tape.addEventListener("pointerleave", () => hold(false));
  tape.addEventListener("focusin", () => hold(true));
  tape.addEventListener("focusout", () => hold(false));

  let latest = null;
  const draw = (spreads) => {
    latest = spreads;
    const { stocks } = spreads;
    count = stocks.length;
    fill(
      list,
      stocks.map((s) => item(s, isCopy(s, spreads))),
      byHand() ? null : stocks.slice(0, IN_VIEW).map((s) => item(s, isCopy(s, spreads), true)),
    );
    settle();
  };
  withCalm((now) => {
    calm = now;
    if (latest) draw(latest);
  });
  return { el: [tape, tools], draw };
}
