import { sleep, wake, withCalm } from "./frame.js";
import { falloff, FAMILIES, GAP, lineRange, lineSpan } from "./geometry.js";

const ALPHA = 0.035;
const ALPHA_SCROLLED = 0.025;
const SCROLL_SHIFT = 30;

const REACH = 160;
const POINTER_LIFT = 0.2;

const PULSE_EVERY = 1200;
const PULSE_TIME = 1800;
const PULSE_MOST = 3;
const PULSE_LIFT = 0.3;
const PULSE_TAIL = GAP * 7;

/**
 * @typedef {object} Pulse
 * @property {0 | 1} family
 * @property {number} line
 * @property {boolean} backwards
 * @property {number} age
 */

/**
 * The background. `still` draws it once and leaves it: use it on every page
 * that shows live prices, where motion makes changing numbers harder to read.
 * @param {HTMLCanvasElement} canvas
 * @param {boolean} still
 * @returns {() => void} Takes it down again.
 */
function drawLattice(canvas, still) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const ink = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();

  let width = 0;
  let height = 0;
  let scrolled = 0; // 0 at the top, 1 after one screen
  /** @type {Pulse[]} */
  let pulses = [];
  let sincePulse = 0;
  const pointer = { x: 0, y: 0, here: false, strength: 0 };

  const measure = () => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
  };

  const stroke = (family, line, from, to) => {
    const { dx, dy, nx, ny } = FAMILIES[family];
    const x = line * GAP * nx;
    const y = line * GAP * ny;
    ctx.moveTo(x + from * dx, y + from * dy);
    ctx.lineTo(x + to * dx, y + to * dy);
  };

  const draw = () => {
    const shift = scrolled * SCROLL_SHIFT;
    const box = { width, top: shift, bottom: height + shift };
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(0, -shift);

    ctx.globalAlpha = ALPHA + (ALPHA_SCROLLED - ALPHA) * scrolled;
    ctx.beginPath();
    for (const family of [0, 1]) {
      const [first, last] = lineRange(FAMILIES[family], box);
      for (let line = first; line <= last; line++) {
        const span = lineSpan(FAMILIES[family], line, box);
        if (span) stroke(family, line, ...span);
      }
    }
    ctx.stroke();

    if (pointer.strength > 0.01) {
      const px = pointer.x;
      const py = pointer.y + shift;
      for (const family of [0, 1]) {
        const { dx, dy, nx, ny } = FAMILIES[family];
        const across = px * nx + py * ny;
        const along = px * dx + py * dy;
        for (let line = Math.ceil((across - REACH) / GAP); line * GAP <= across + REACH; line++) {
          for (let j = Math.floor((along - REACH) / GAP); j * GAP <= along + REACH; j++) {
            const lift = falloff(Math.hypot(line * GAP - across, (j + 0.5) * GAP - along), REACH) * POINTER_LIFT * pointer.strength;
            if (lift < 0.004) continue;
            ctx.globalAlpha = lift;
            ctx.beginPath();
            stroke(family, line, j * GAP, (j + 1) * GAP);
            ctx.stroke();
          }
        }
      }
    }

    for (const pulse of pulses) {
      const span = lineSpan(FAMILIES[pulse.family], pulse.line, box);
      if (!span) continue;
      const [from, to] = span;
      // The head runs on past the far edge by the length of its tail, so the tail leaves too.
      const head = (pulse.age / PULSE_TIME) * (to - from + PULSE_TAIL);
      for (let j = Math.floor(from / GAP); j * GAP < to; j++) {
        const middle = (j + 0.5) * GAP;
        const behind = head - (pulse.backwards ? to - middle : middle - from);
        if (behind < 0 || behind > PULSE_TAIL) continue;
        ctx.globalAlpha = PULSE_LIFT * (1 - behind / PULSE_TAIL) ** 2;
        ctx.beginPath();
        stroke(pulse.family, pulse.line, j * GAP, (j + 1) * GAP);
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  const launch = () => {
    const family = Math.random() < 0.5 ? 0 : 1;
    const [first, last] = lineRange(FAMILIES[family], { width, top: 0, bottom: height });
    // Skip the short lines that only clip a corner.
    const inset = Math.floor((last - first) / 6);
    const line = first + inset + Math.floor(Math.random() * (last - first - 2 * inset + 1));
    pulses.push({ family, line, backwards: Math.random() < 0.5, age: 0 });
  };

  const step = (dt) => {
    pulses = pulses.filter((p) => (p.age += dt) < PULSE_TIME);
    sincePulse += dt;
    if (sincePulse >= PULSE_EVERY && pulses.length < PULSE_MOST) {
      sincePulse = 0;
      launch();
    }
    pointer.strength += ((pointer.here ? 1 : 0) - pointer.strength) * (1 - Math.exp(-dt / 120));
    draw();
    return true;
  };

  const over = new AbortController();
  const { signal } = over;
  const onResize = () => {
    measure();
    draw();
  };
  onResize();
  addEventListener("resize", onResize, { signal });
  if (still) return () => over.abort();

  const onScroll = () => {
    scrolled = Math.min(1, Math.max(0, scrollY / innerHeight));
  };
  onScroll();
  addEventListener("scroll", onScroll, { passive: true, signal });
  addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "touch") Object.assign(pointer, { x: e.clientX, y: e.clientY, here: true });
    },
    { passive: true, signal },
  );
  document.documentElement.addEventListener(
    "pointerleave",
    () => {
      pointer.here = false;
    },
    { signal },
  );
  wake(step);
  return () => {
    sleep(step);
    over.abort();
  };
}

/** Draws the page's lattice, if it has one, and again whenever its `data-still` or the system's motion setting changes. */
export function startLattice() {
  const canvas = document.querySelector("canvas.lattice");
  if (!canvas) return;
  let calm = true;
  let stop = () => {};
  const again = () => {
    stop();
    stop = drawLattice(canvas, calm || canvas.hasAttribute("data-still"));
  };
  withCalm((now) => {
    calm = now;
    again();
  });
  new MutationObserver(again).observe(canvas, { attributeFilter: ["data-still"] });
}
