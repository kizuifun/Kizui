/**
 * Draws one frame. `dt` is the time since the last one in ms, capped so that
 * nothing leaps after a pause. Returns true while it needs another frame.
 * @typedef {(dt:number) => boolean} Step
 */

const awake = new Set();
let frame = 0;
let last = 0;
let listening = false;

/** @param {number} now */
function tick(now) {
  const dt = Math.min(now - last, 50);
  last = now;
  for (const step of awake) if (!step(dt)) awake.delete(step);
  frame = awake.size > 0 ? requestAnimationFrame(tick) : 0;
}

function start() {
  if (frame !== 0 || awake.size === 0 || document.hidden) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

function onVisibility() {
  if (document.hidden) {
    cancelAnimationFrame(frame);
    frame = 0;
  } else start();
}

/**
 * The page's only requestAnimationFrame loop. It runs while some step needs
 * frames and stops when none does or the document is hidden.
 * @param {Step} step
 */
export function wake(step) {
  if (!listening) {
    document.addEventListener("visibilitychange", onVisibility);
    listening = true;
  }
  awake.add(step);
  start();
}

/** @param {Step} step */
export function sleep(step) {
  awake.delete(step);
}

const reduce = matchMedia("(prefers-reduced-motion: reduce)");

/** Whether the reader asked for less motion. */
export const isCalm = () => reduce.matches;

/**
 * Runs `set` now and again whenever the system setting changes. What it returns
 * is run before the next time.
 * @param {(calm:boolean) => (() => void) | void} set
 */
export function withCalm(set) {
  let undo = set(isCalm());
  reduce.addEventListener("change", () => {
    undo?.();
    undo = set(isCalm());
  });
}
