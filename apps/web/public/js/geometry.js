/*
 * The lattice: two families of parallel lines, 45 and 135 degrees, GAP apart.
 * Line k of a family is every point p with p·n = k·GAP. Along it, the lines of
 * the other family cross at every multiple of GAP, so a segment between two
 * crossings is [j·GAP, (j+1)·GAP].
 */

export const GAP = 34;
const S = Math.SQRT1_2;

/**
 * @typedef {object} Family
 * @property {number} dx Unit vector along the lines.
 * @property {number} dy
 * @property {number} nx Unit vector across them.
 * @property {number} ny
 */

/** @type {[Family, Family]} */
export const FAMILIES = [
  { dx: S, dy: S, nx: S, ny: -S },
  { dx: S, dy: -S, nx: S, ny: S },
];

/**
 * The box to cover: the viewport, moved down by however far the lattice has shifted up.
 * @typedef {object} Box
 * @property {number} width
 * @property {number} top
 * @property {number} bottom
 */

/**
 * The first and last line of a family that touch the box.
 * @param {Family} f
 * @param {Box} box
 * @returns {[number, number]}
 */
export function lineRange(f, box) {
  const across = [0, box.width].flatMap((x) => [box.top, box.bottom].map((y) => (x * f.nx + y * f.ny) / GAP));
  return [Math.ceil(Math.min(...across)), Math.floor(Math.max(...across))];
}

/**
 * Where line k enters and leaves the box, as distances along it, or null when it misses.
 * @param {Family} f
 * @param {number} k
 * @param {Box} box
 * @returns {[number, number] | null}
 */
export function lineSpan(f, k, box) {
  const clip = (origin, d, lo, hi) => {
    const a = (lo - origin) / d;
    const b = (hi - origin) / d;
    return a < b ? [a, b] : [b, a];
  };
  const [x0, x1] = clip(k * GAP * f.nx, f.dx, 0, box.width);
  const [y0, y1] = clip(k * GAP * f.ny, f.dy, box.top, box.bottom);
  const from = Math.max(x0, y0);
  const to = Math.min(x1, y1);
  return to > from ? [from, to] : null;
}

/**
 * 1 at the pointer, 0 at `reach`, with no edge at either end.
 * @param {number} distance
 * @param {number} reach
 * @returns {number}
 */
export function falloff(distance, reach) {
  const t = Math.max(0, 1 - distance / reach);
  return t * t * (3 - 2 * t);
}
