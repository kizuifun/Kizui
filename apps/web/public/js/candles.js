import { fill, h } from "./dom.js";
import { newYork, price } from "./format.js";

/** @import { Candle, Trade } from "./futures.js" */

/*
 * The chart of the practice page: candles, or a line through single trades.
 * A candle that closed higher is hollow and one that closed lower is filled,
 * so they can be told apart without colour.
 */

const RULES = 5;
/** Pixels that one candle needs. */
const CANDLE_PX = 9;

/**
 * Prices to rule the plot with: one, two or five times a power of ten apart.
 * @param {bigint} low
 * @param {bigint} high
 * @returns {bigint[]}
 */
export function rulesOf(low, high) {
  const apart = (high - low) / BigInt(RULES);
  let step = 1n;
  while (step < apart) {
    const first = step.toString()[0];
    step = first === "2" ? (step / 2n) * 5n : step * 2n;
  }
  const rules = [];
  for (let at = (low / step + 1n) * step; at < high; at += step) rules.push(at);
  return rules;
}

/**
 * The price at the top and at the bottom of the plot.
 * @param {bigint[]} prices
 * @returns {[low:bigint, high:bigint]}
 */
export function spanOf(prices) {
  const low = prices.reduce((a, b) => (b < a ? b : a));
  const high = prices.reduce((a, b) => (b > a ? b : a));
  // A price that never moved still needs some room around it.
  const room = (high - low) / 12n || high / 2000n || 1n;
  return [low - room, high + room];
}

/**
 * @typedef {object} Line A price that matters to an open position.
 * @property {string} label
 * @property {bigint} price
 * @property {string} [className]
 */

/** @returns {{ el:HTMLElement, draw:(what:{ candles?:Candle[], trades?:Trade[], mark:bigint | null, lines:Line[], label:string }) => void }} */
export function candleChart() {
  const el = h("figure", { class: "candles" });
  el.own = true;
  let shown = null;
  let near = null;

  function draw(what = shown) {
    shown = what;
    const { candles, trades, mark, lines, label } = what;
    const width = el.clientWidth || 600;
    const points = candles ? candles.slice(-Math.max(24, Math.floor((width - 72) / CANDLE_PX))) : [...trades].reverse();
    if (points.length === 0) return fill(el, h("p", { class: "dim" }, "Nobody has traded this yet."));

    const [low, high] = spanOf([...points.flatMap((p) => (candles ? [p.h, p.l] : p.px)), ...(mark === null ? [] : [mark])]);
    const y = (value) => Number(((high - value) * 1_000_000n) / (high - low)) / 10_000;
    const slot = 100 / points.length;
    const [from, to] = [points[0].t, Math.max(points.at(-1).t, points[0].t + 1)];
    const x = candles ? (_, i) => (i + 0.5) * slot : (p) => ((p.t - from) / (to - from)) * 100;

    const follow = (e) => {
      const box = e.currentTarget.getBoundingClientRect();
      const at = ((e.clientX - box.left) / box.width) * 100;
      const found = points.reduce((best, p, i) => (Math.abs(x(p, i) - at) < Math.abs(x(points[best], best) - at) ? i : best), 0);
      if (found === near) return;
      near = found;
      draw();
    };
    const leave = () => {
      near = null;
      draw();
    };
    const step = (by) => {
      near = Math.min(points.length - 1, Math.max(0, (near ?? points.length - 1) + by));
      draw();
    };
    if (near !== null && near >= points.length) near = null;
    const read = points[near ?? points.length - 1];
    const inside = (value) => value > low && value < high;

    fill(
      el,
      h("figcaption", { class: "figure" }, h("span", null, `${newYork(new Date(read.t).toISOString())} New York`), candles ? ["o", "h", "l", "c"].map((k, i) => h("span", null, h("span", { class: "dim" }, `${["Open", "High", "Low", "Close"][i]} `), price(read[k]))) : h("span", null, h("span", { class: "dim" }, "Trade "), price(read.px))),
      h(
        "div",
        {
          class: "candle-plot",
          role: "img",
          tabindex: "0",
          "aria-label": `${label}. Use the arrow keys to read it.`,
          onpointermove: follow,
          onpointerdown: follow,
          onpointerleave: leave,
          onblur: leave,
          onkeydown: (e) => {
            const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (!by) return;
            e.preventDefault();
            step(by);
          },
        },
        h(
          "svg",
          { viewBox: "0 0 100 100", preserveAspectRatio: "none", "aria-hidden": "true" },
          h("path", { key: "grid", class: "grid", d: rulesOf(low, high).map((r) => `M0 ${y(r)}H100`).join("") }),
          near !== null && h("path", { key: "hair", class: "hair", d: `M${x(read, near)} 0V100` }),
          candles ? candlePaths(points, x, y, slot) : h("path", { key: "tick", class: "tick", d: tickPath(points, x, y) }),
          lines.filter((l) => inside(l.price)).map((l, i) => h("path", { key: `line ${i}`, class: `level ${l.className ?? ""}`, d: `M0 ${y(l.price)}H100` })),
          mark !== null && h("path", { key: "mark", class: "now", d: `M0 ${y(mark)}H100` }),
        ),
        rulesOf(low, high).map((r) => h("span", { key: `rule ${r}`, class: "y figure", style: `--at:${y(r)}%`, "aria-hidden": "true" }, price(r))),
        lines.filter((l) => inside(l.price)).map((l, i) => h("span", { key: `name ${i}`, class: `level-name ${l.className ?? ""}`, style: `--at:${y(l.price)}%;--nth:${i % 4}` }, l.label)),
        mark !== null && h("span", { key: "now", class: "y now figure", style: `--at:${y(mark)}%` }, price(mark)),
      ),
      h("div", { class: "x figure dim", "aria-hidden": "true" }, [0, 0.5, 1].map((part) => h("span", null, newYork(new Date(candles ? points[Math.round(part * (points.length - 1))].t : from + part * (to - from)).toISOString())))),
    );
  }

  new ResizeObserver(() => shown && draw()).observe(el);
  return { el, draw };
}

/** One path for those that rose and one for those that fell. */
function candlePaths(candles, x, y, slot) {
  const half = slot * 0.32;
  const path = (those) =>
    candles
      .map((c, i) => {
        if (those !== c.c >= c.o) return "";
        const [top, bottom] = c.c >= c.o ? [c.c, c.o] : [c.o, c.c];
        const at = x(c, i);
        return `M${at} ${y(c.h)}V${y(top)}M${at} ${y(bottom)}V${y(c.l)}M${at - half} ${y(top)}H${at + half}V${y(bottom)}H${at - half}Z`;
      })
      .join("");
  return [h("path", { key: "rose", class: "rose", d: path(true) }), h("path", { key: "fell", class: "fell", d: path(false) })];
}

/** A price stands until the next trade. */
const tickPath = (trades, x, y) => trades.map((t, i) => (i === 0 ? `M${x(t)} ${y(t.px)}` : `H${x(t)}V${y(t.px)}`)).join("");
