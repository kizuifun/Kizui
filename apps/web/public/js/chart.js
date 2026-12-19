import { formatFixed } from "@kizui/sdk/format.js";
import { followHistory } from "./api.js";
import { fill, h } from "./dom.js";
import { count, newYork, usd } from "./format.js";
import { pathOf, pointsOf, priceScaleOf, pricesOf, scaleOf } from "./line.js";
import { asOf, button, choice, empty, failed, loading, stockLogo } from "./parts.js";

/** @import { History } from "./api.js" */

const DAYS = [
  ["1", "1 day"],
  ["7", "7 days"],
];

/** From here on a gap needs a word of explanation beside the chart. Basis points. */
const WIDE_GAP_BPS = 500n;
const MOST_ROWS = 100;

/**
 * Remembers the last result, because a chart is drawn again for every move of the pointer.
 * @template T
 * @param {(history:History) => T} make
 * @returns {(history:History) => T}
 */
function once(make) {
  let [from, made] = [null, null];
  return (history) => {
    if (history !== from) [from, made] = [history, make(history)];
    return made;
  };
}

/** @param {string} text */
const signed = (text) => `${/^-|^[0.]+$/.test(text) ? "" : "+"}${text} bps`;

/**
 * Which point the pointer is near. null when it is not over the plot.
 * @param {() => void} redraw
 */
function pointerOf(redraw) {
  const pointer = {
    near: null,
    set(near) {
      if (near === pointer.near) return;
      pointer.near = near;
      redraw();
    },
  };
  return pointer;
}

/**
 * The plot, 100 by 100.
 * @param {object} plot
 * @param {Array<{ t:number }>} plot.points
 * @param {(p:{ t:number }) => number} plot.x
 * @param {string} plot.label
 * @param {Array<[className:string, d:string]>} plot.paths
 * @param {number | null} plot.mark How far down the marker stands, in percent.
 * @param {Array<[text:string, percent:number, className?:string]>} plot.rules The figures beside the plot.
 * @param {ReturnType<typeof pointerOf>} plot.pointer
 */
function plot({ points, x, label, paths, mark, rules, pointer }) {
  const follow = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const share = ((e.clientX - box.left) / box.width) * 100;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p) - share) < Math.abs(x(points[best]) - share)) best = i;
    });
    pointer.set(best);
  };
  const shown = pointer.near === null ? null : (points[pointer.near] ?? points.at(-1));
  return h(
    "div",
    { class: "plot", onpointermove: follow, onpointerdown: follow, onpointerleave: () => pointer.set(null) },
    h(
      "svg",
      { viewBox: "0 0 100 100", preserveAspectRatio: "none", role: "img", "aria-label": label },
      paths.map(([className, d]) => h("path", { class: className, d })),
      shown && h("path", { class: "hair", d: `M${x(shown)} 0V100` }),
    ),
    shown && mark !== null && h("span", { key: "marker", class: "marker", style: `--at: ${x(shown)}%; --down: ${mark}%` }),
    rules.map(([text, percent, className]) => h("span", { class: className ? `y figure ${className}` : "y figure", style: `--at: ${percent}%` }, text)),
  );
}

/**
 * Two lines: what a share cost on chain after every cost, and what it cost on Wall Street.
 * @param {() => void} redraw Called when the pointer moves over them.
 * @returns {(history:History, onRetry:() => void) => HTMLElement}
 */
export function priceLine(redraw) {
  const pointer = pointerOf(redraw);
  const drawn = once((history) => {
    const points = pricesOf(history);
    const scale = priceScaleOf(points);
    const line = (of) => pathOf(points, of, scale.x, scale.y);
    return {
      points,
      scale,
      paths: scale && [
        ["wall", line((p) => p.wall.value)],
        ["spread", line((p) => p.chain.value)],
      ],
    };
  });
  return (history, onRetry) => {
    const { points, scale, paths } = drawn(history);
    if (!scale) return empty(`No price of ${history.symbol} was stored in this period.`, button("Check again", { onclick: onRetry }));

    const { x, y, highest, lowest, above } = scale;
    const gap = history.readings.at(-1)?.netSpreadBps ?? null;
    const shown = points[pointer.near ?? points.length - 1] ?? points.at(-1);
    const [first, last] = [points[0], points.at(-1)];
    const one = above?.count === 1;
    return h(
      "figure",
      { class: "chart", key: "prices" },
      h(
        "figcaption",
        null,
        h("span", { class: "key chain" }, "On chain"),
        h("output", { class: "figure" }, usd(shown.chain.text) ?? "no price"),
        h("span", { class: "key wall" }, "Wall Street ", h("span", { class: "figure" }, usd(shown.wall.text) ?? "no price")),
        h("span", { class: "dim figure" }, `${newYork(shown.at)} New York`),
      ),
      plot({
        points,
        x,
        label: `Price of ${history.symbol} from ${newYork(first.at)} to ${newYork(last.at)}. Highest ${usd((above?.peak ?? highest).text)}, lowest ${usd(lowest.text)}.`,
        paths,
        mark: shown.chain.value === null ? null : Math.max(0, y(shown.chain.value)),
        rules: [[usd(highest.text), y(highest.value)], ...(lowest.value < highest.value ? [[usd(lowest.text), y(lowest.value)]] : [])],
        pointer,
      }),
      h("div", { class: "x figure dim" }, h("span", null, newYork(first.at)), last.t > first.t && h("span", null, newYork(last.at))),
      above &&
        h("p", null, `${count(above.count)} ${one ? "price" : "prices"} went higher, up to ${usd(above.peak.text)}, and ${one ? "runs" : "run"} off the top of the chart.`),
      gap !== null &&
        BigInt(gap) >= WIDE_GAP_BPS &&
        h(
          "p",
          null,
          `The last on-chain price is ${formatFixed(BigInt(gap), 2, { suffix: "%" })} above Wall Street. A small pool gets much dearer when ${usd(history.usdSize)} is spent at once, and the Desk shows the price impact at any size.`,
        ),
      h(
        "p",
        { class: "dim" },
        `On chain is the price per share when buying ${usd(history.usdSize)}, after the pool fee, price impact and gas. A reading is taken every five minutes and kept for seven days.`,
      ),
    );
  };
}

/**
 * Net spread over time, with the zero rule across it. Below the rule, the stock was cheaper than Wall Street.
 * @param {() => void} redraw Called when the pointer moves over it.
 * @returns {(history:History) => HTMLElement | null} null when no reading has a spread.
 */
export function spreadLine(redraw) {
  const pointer = pointerOf(redraw);
  const drawn = once((history) => {
    const points = pointsOf(history);
    if (points.length === 0) return null;
    const { x, y } = scaleOf(points);
    return {
      points,
      x,
      y,
      paths: [
        ["zero", `M0 ${y(0)}H100`],
        ["spread", pathOf(points, (p) => p.bps, x, y)],
      ],
      highest: points.reduce((a, b) => (b.bps > a.bps ? b : a)),
      lowest: points.reduce((a, b) => (b.bps < a.bps ? b : a)),
    };
  });
  return (history) => {
    const made = drawn(history);
    if (!made) return null;
    const { points, x, y, paths, highest, lowest } = made;
    const shown = points[pointer.near ?? points.length - 1] ?? points.at(-1);
    const [first, last] = [points[0], points.at(-1)];
    return h(
      "figure",
      { class: "chart", key: "spreads" },
      h(
        "figcaption",
        null,
        h("span", null, pointer.near === null ? "Newest reading" : shown.hourly ? "Mean of the hour" : "Reading"),
        h("output", { class: "figure" }, signed(shown.text)),
        h("span", { class: "dim figure" }, `${newYork(shown.at)} New York`),
      ),
      plot({
        points,
        x,
        label: `Net spread from ${newYork(first.at)} to ${newYork(last.at)}. Highest ${signed(highest.text)}, lowest ${signed(lowest.text)}.`,
        paths,
        mark: y(shown.bps),
        rules: [
          ...(highest.bps > 0 ? [[signed(highest.text), y(highest.bps)]] : []),
          ["0 bps", y(0), "rule"],
          ...(lowest.bps < 0 ? [[signed(lowest.text), y(lowest.bps)]] : []),
        ],
        pointer,
      }),
      h("div", { class: "x figure dim" }, h("span", null, newYork(first.at)), h("span", null, newYork(last.at))),
      h(
        "p",
        { class: "dim" },
        "The rule at zero is the Wall Street price. Below it the stock was cheaper on chain. A break in the line is a snapshot that was not taken.",
      ),
      h(
        "details",
        { class: "as-table" },
        h("summary", null, "Show the readings as a table"),
        h(
          "table",
          { class: "table plain" },
          h("caption", null, `${points.length > MOST_ROWS ? `The newest ${MOST_ROWS} of ${points.length}.` : "Newest first."} Times are New York.`),
          h("thead", null, h("tr", null, h("th", { scope: "col" }, "Time"), h("th", { scope: "col", class: "right" }, "Net spread"))),
          h(
            "tbody",
            null,
            points
              .slice(-MOST_ROWS)
              .reverse()
              .map((p) => h("tr", { key: p.at }, h("td", { class: "figure" }, newYork(p.at)), h("td", { class: "right num-12" }, signed(p.text)))),
          ),
        ),
      ),
    );
  };
}

let charts = 0;

/**
 * Loads one stock's stored prices and draws them. Looks after itself until it is stopped.
 * @param {string} symbol
 * @returns {{ el:HTMLElement, symbol:string, stop:() => void }}
 */
export function priceChart(symbol) {
  const el = h("section", { class: "price-chart", "aria-label": `Price of ${symbol}` });
  el.own = true;
  const id = `period-${++charts}`;
  const line = priceLine(draw);
  let days = "1";
  let answer;
  let reading;

  function start() {
    reading?.stop();
    reading = followHistory({ symbol, days }, (next) => {
      answer = next;
      draw();
    });
  }
  const retry = () => reading.retry();

  function draw() {
    const { data, error } = answer;
    fill(
      el,
      h(
        "div",
        { class: "price-head", key: "head" },
        h("span", { class: "with-logo" }, stockLogo(symbol), h("strong", { class: "ticker" }, symbol)),
        choice({
          id,
          label: "Period",
          options: DAYS,
          value: days,
          onChange(next) {
            days = next;
            start();
          },
        }),
      ),
      data
        ? [line(data, retry), asOf(answer)]
        : error?.code === "UNKNOWN_SYMBOL"
          ? empty(`No snapshot has ever included ${symbol}, so there is no price to draw.`, button("Check again", { onclick: retry }))
          : error
            ? failed("The chart did not load", error.message, retry)
            : loading(`the price of ${symbol}`, 5),
    );
  }
  start();
  return { el, symbol, stop: () => reading.stop() };
}
