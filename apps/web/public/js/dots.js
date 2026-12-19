/*
 * The dot matrix on the about page: when the two halves of the mark are apart,
 * which dots have changed over, and how large each dot is. All times in seconds.
 */

export const LOOP = 18;

/** Sizes a dot can have, as a share of the largest. A few clear steps read as a display, a smooth range as a blur. */
const SIZES = [0, 0.36, 0.56, 0.78, 1];
const STEP = 1 / (SIZES.length - 1);

const CHANGE = 1.6;
const HALVES = {
  left: { leaves: 4, returns: 12.4 },
  right: { leaves: 2.6, returns: 14 },
};
/** @typedef {keyof typeof HALVES} Half */

/**
 * 0 to 1, always the same for the same pair.
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
export function hash(a, b) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * @param {number} from
 * @param {number} to
 * @param {number} x
 * @returns {number}
 */
export function smooth(from, to, x) {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * How many of a half's dots show it away from the other half. The loop starts and ends with the mark whole.
 * @param {Half} half
 * @param {number} t
 * @returns {number}
 */
export function apart(half, t) {
  const { leaves, returns } = HALVES[half];
  return smooth(leaves, leaves + CHANGE, t) * (1 - smooth(returns, returns + CHANGE, t));
}

/**
 * When a dot changes over. Partly shared along a row, so that the change runs in streaks.
 * @param {number} column
 * @param {number} row
 * @returns {number}
 */
export function turnOf(column, row) {
  return 0.55 * hash(column, row) + 0.45 * hash(row * 3.1, 7.7);
}

/**
 * The size of a dot for a brightness from 0 to 1.
 * @param {number} brightness
 * @returns {number}
 */
export function sizeOf(brightness) {
  return SIZES[Math.min(SIZES.length - 1, Math.max(0, Math.round(brightness / STEP)))];
}
