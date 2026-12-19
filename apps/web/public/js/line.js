/** @import { History } from "./api.js" */

/*
 * Where the history line goes. Positions on a screen are ordinary numbers;
 * every figure that is printed comes from the API's own text.
 */

const HOUR_MS = 3_600_000;
/** Past these, a snapshot is missing in between and the line is broken instead of guessed. */
const READING_GAP_MS = 450_000;
const HOURLY_GAP_MS = 1.5 * HOUR_MS;

/**
 * @typedef {object} Point
 * @property {string} at
 * @property {number} t Milliseconds, for the position.
 * @property {number} bps Basis points.
 * @property {string} text The API's own text of the same figure.
 * @property {boolean} hourly
 */

/**
 * Stored readings with a spread, oldest first. An hour that was rolled up stands at its middle, at its mean.
 * @param {Pick<History, "hourly" | "readings">} history
 * @returns {Point[]}
 */
export function pointsOf(history) {
  const points = [];
  for (const h of history.hourly) {
    if (h.meanNetSpreadBps === null) continue;
    const t = Date.parse(h.hourStart) + HOUR_MS / 2;
    points.push({ at: new Date(t).toISOString(), t, bps: Number(h.meanNetSpreadBps), text: h.meanNetSpreadBps, hourly: true });
  }
  for (const r of history.readings) {
    if (r.netSpreadBps === null) continue;
    points.push({ at: r.takenAt, t: Date.parse(r.takenAt), bps: Number(r.netSpreadBps), text: r.netSpreadBps, hourly: false });
  }
  return points;
}

/**
 * Splits the points wherever a snapshot is missing.
 * @template P
 * @param {P[]} points
 * @returns {P[][]}
 */
export function unbroken(points) {
  const runs = [];
  points.forEach((p, i) => {
    const before = points[i - 1];
    const gap = before && (before.hourly || p.hourly) ? HOURLY_GAP_MS : READING_GAP_MS;
    if (before && p.t - before.t <= gap) runs.at(-1).push(p);
    else runs.push([p]);
  });
  return runs;
}

/**
 * The plot is 100 by 100. Zero is always inside it, because crossing zero is the question.
 * @param {Point[]} points
 */
export function scaleOf(points) {
  const values = points.map((p) => p.bps);
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const room = (top - bottom || 2) * 0.08;
  const [high, low] = [top + room, bottom - room];
  const first = points[0].t;
  const span = points.at(-1).t - first;
  return {
    x: (p) => (span === 0 ? 50 : ((p.t - first) / span) * 100),
    y: (bps) => ((high - bps) / (high - low)) * 100,
  };
}

/**
 * @typedef {object} Price
 * @property {number | null} value For the position. null where no price was read.
 * @property {string | null} text The API's own text of the same price.
 */

/** @typedef {Price & { value:number, text:string }} Known */

/**
 * @param {Price} p
 * @returns {p is Known}
 */
const isKnown = (p) => p.value !== null;

/**
 * @typedef {object} PricePoint
 * @property {string} at
 * @property {number} t
 * @property {false} hourly
 * @property {Price} chain Per share, after every cost.
 * @property {Price} wall
 */

/**
 * @param {string | null} text
 * @returns {Price}
 */
const priceOf = (text) => ({ text, value: text === null ? null : Number(text) });

/**
 * Stored readings with at least one price, oldest first. An hour that was rolled up keeps no price.
 * @param {Pick<History, "readings">} options
 * @returns {PricePoint[]}
 */
export function pricesOf({ readings }) {
  return readings
    .filter((r) => r.netPricePerShare !== null || r.wallStPrice !== null)
    .map((r) => ({ at: r.takenAt, t: Date.parse(r.takenAt), hourly: false, chain: priceOf(r.netPricePerShare), wall: priceOf(r.wallStPrice) }));
}

/** @param {Known[]} prices */
const middle = (prices) => [...prices].sort((a, b) => a.value - b.value)[prices.length >> 1]?.value ?? 0;

/**
 * The plot is 100 by 100 and runs from the lowest price to the highest, with a little room. null without a price.
 * A pool that was almost empty for a while can quote fifty times the usual price, which would press the rest of
 * the line flat. Prices above twice the usual one are left to run off the top, and `above` is there to say so.
 * @param {PricePoint[]} points
 */
export function priceScaleOf(points) {
  const lines = [points.map((p) => p.chain).filter(isKnown), points.map((p) => p.wall).filter(isKnown)];
  const all = lines.flat();
  if (all.length === 0) return null;
  const top = 2 * Math.max(...lines.map(middle));
  const prices = all.filter((p) => p.value <= top);
  const higher = (a, b) => (b.value > a.value ? b : a);
  const highest = prices.reduce(higher);
  const lowest = prices.reduce((a, b) => (b.value < a.value ? b : a));
  const room = (highest.value - lowest.value || highest.value || 1) * 0.08;
  const [high, low] = [highest.value + room, lowest.value - room];
  const first = points[0].t;
  const span = points.at(-1).t - first;
  return {
    highest,
    lowest,
    /** The prices that run off the top: how many, and the highest. null when all of them fit. */
    above: all.length > prices.length ? { count: all.length - prices.length, peak: all.reduce(higher) } : null,
    x: (p) => (span === 0 ? 50 : ((p.t - first) / span) * 100),
    y: (value) => ((high - value) / (high - low)) * 100,
  };
}

/**
 * An SVG path through one value of every point, broken where a snapshot or the value is missing.
 * @template P
 * @param {P[]} points
 * @param {(p:P) => number | null} of
 * @param {(p:P) => number} x
 * @param {(value:number) => number} y
 * @returns {string}
 */
export function pathOf(points, of, x, y) {
  return (
    unbroken(points.filter((p) => of(p) !== null))
      // A reading on its own is drawn as a short dash, or it would not show at all.
      .map((run) => (run.length === 1 ? `M${x(run[0]) - 0.2} ${y(of(run[0]))}h.4` : `M${run.map((p) => `${x(p)} ${y(of(p))}`).join("L")}`))
      .join("")
  );
}
