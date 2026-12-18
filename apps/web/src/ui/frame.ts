import { useSyncExternalStore } from "react";

/**
 * Draws one frame. `dt` is the time since the last one in ms, capped so that
 * nothing leaps after a pause. Returns true while it needs another frame.
 */
export type Step = (dt: number) => boolean;

const awake = new Set<Step>();
let frame = 0;
let last = 0;
let listening = false;

function tick(now: number): void {
  const dt = Math.min(now - last, 50);
  last = now;
  for (const step of awake) if (!step(dt)) awake.delete(step);
  frame = awake.size > 0 ? requestAnimationFrame(tick) : 0;
}

function start(): void {
  if (frame !== 0 || awake.size === 0 || document.hidden) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

function onVisibility(): void {
  if (document.hidden) {
    cancelAnimationFrame(frame);
    frame = 0;
  } else start();
}

/**
 * The page's only requestAnimationFrame loop. It runs while some step needs
 * frames and stops when none does or the document is hidden.
 */
export function wake(step: Step): void {
  if (!listening) {
    document.addEventListener("visibilitychange", onVisibility);
    listening = true;
  }
  awake.add(step);
  start();
}

export function sleep(step: Step): void {
  awake.delete(step);
}

const REDUCE = "(prefers-reduced-motion: reduce)";

/** Follows the system setting as it changes. Still on the server, so nothing moves before it is known. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = matchMedia(REDUCE);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => matchMedia(REDUCE).matches,
    () => true,
  );
}
