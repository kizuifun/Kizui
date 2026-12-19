import { isCopy } from "./api.js";
import { fill, h } from "./dom.js";
import { bps, usd } from "./format.js";
import { wake, withCalm } from "./frame.js";
import { num } from "./motion.js";
import { button, select, stockLogo, verdictBadge } from "./parts.js";
import { openRoute } from "./route.js";
import { cameraFor, DEG, fibonacciSphere, gridPath, HORIZON, nearestTurn, outlineOf, radiusFor } from "./sphere.js";
import { VERDICTS } from "./verdict.js";

/**
 * @import { Spreads, Stock } from "./api.js"
 * @import { Place } from "./sphere.js"
 */

const FRAME_MS = 1000 / 60;
/** Degrees in a 60th of a second while nobody touches it: a turn in two minutes. */
const DRIFT = 0.05;
const MAX_PITCH = 75;
const FRICTION = 0.94;
const STILL = 0.004;
const AIM_EASE = 0.12;
const CLICK_SLOP = 6;
const TOUCH_SLOP = 10;
/** A card nearer than this is written out, and any other is only its logo. Two numbers, so that none flickers between them. */
const WRITTEN_FROM = 0.74;
const WRITTEN_UNTIL = 0.7;

const clampPitch = (deg) => Math.max(-MAX_PITCH, Math.min(MAX_PITCH, deg));

/** Where the ball is turned to, how fast it is turning, and the elements it moves. */
class Ball {
  yaw = 0;
  pitch = 12;
  vYaw = 0;
  vPitch = 0;
  /** @type {{ yaw:number, pitch:number } | null} */
  aim = null;
  held = false;
  drifting = false;
  /** Reduced motion: follow the hand, carry nothing on. */
  calm = true;
  radius = 0;
  /** @type {Place[]} */
  places = [];
  /** @type {HTMLElement[]} */
  cards = [];
  /** The cards that are written out. */
  written = new WeakSet();

  /** @param {SVGPathElement} grid */
  constructor(grid) {
    this.grid = grid;
  }

  step = (dt) => {
    const frames = dt / FRAME_MS;
    let moving = false;
    if (this.aim) {
      const left = { yaw: this.aim.yaw - this.yaw, pitch: this.aim.pitch - this.pitch };
      const near = Math.abs(left.yaw) + Math.abs(left.pitch) < 0.05;
      const share = this.calm || near ? 1 : 1 - (1 - AIM_EASE) ** frames;
      this.yaw += left.yaw * share;
      this.pitch += left.pitch * share;
      if (share === 1) this.aim = null;
      moving = true;
    } else if (!this.held) {
      const rest = this.drifting && !this.calm ? DRIFT : 0;
      const keep = this.calm ? 0 : FRICTION ** frames;
      this.vYaw = rest + (this.vYaw - rest) * keep;
      this.vPitch *= keep;
      if (Math.abs(this.vYaw - rest) < STILL) this.vYaw = rest;
      if (Math.abs(this.vPitch) < STILL) this.vPitch = 0;
      this.yaw += this.vYaw * frames;
      this.pitch = clampPitch(this.pitch + this.vPitch * frames);
      moving = this.vYaw !== 0 || this.vPitch !== 0;
    }
    this.draw();
    return moving;
  };

  draw() {
    const see = cameraFor(this.radius, this.yaw, this.pitch);
    this.cards.forEach((card, i) => {
      const { x, y, z } = see(this.places[i]);
      const depth = (z - HORIZON) / (1 - HORIZON);
      const seen = depth > 0;
      card.classList.toggle("away", !seen);
      if (!seen) {
        // Hidden and not removed, so that the keyboard can still reach it and bring it round.
        card.style.opacity = "0";
        return;
      }
      const written = z > (this.written.has(card) ? WRITTEN_UNTIL : WRITTEN_FROM);
      if (written) this.written.add(card);
      else this.written.delete(card);
      card.classList.toggle("written", written);
      card.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(written ? 0.5 + 0.5 * z : 0.7 + 0.3 * depth).toFixed(3)})`;
      card.style.opacity = Math.min(1, 0.25 + depth * 3).toFixed(2);
      card.style.zIndex = String(Math.round(z * 1000));
    });
    this.grid.setAttribute("d", gridPath(see));
  }

  /**
   * Brings a place to the front.
   * @param {Place} p
   */
  turnTo(p) {
    this.stop();
    this.aim = { yaw: nearestTurn(this.yaw, -p.lon), pitch: clampPitch(p.lat) };
    wake(this.step);
  }

  stop() {
    this.aim = null;
    this.vYaw = 0;
    this.vPitch = 0;
  }

  /**
   * The hand moved by this many pixels over `ms`. What is under it stays under it.
   * @param {number} dx
   * @param {number} dy
   * @param {number} ms
   */
  pull(dx, dy, ms) {
    const frames = Math.max(1, ms / FRAME_MS);
    const [yaw, pitch] = [(dx / this.radius) * DEG * 0.7, (dy / this.radius) * DEG * 0.7];
    this.yaw += yaw;
    this.pitch = clampPitch(this.pitch + pitch);
    this.vYaw = yaw / frames;
    this.vPitch = pitch / frames;
    wake(this.step);
  }
}

/**
 * By name, so that a refresh that reorders the spreads does not move a card. A token that only
 * shares a ticker is left out: the chart and the routes behind its card would be the other one's.
 * @param {Spreads} spreads
 * @returns {Array<{ symbol:string, token:string, quote:Stock | null }>}
 */
function cardsOf(spreads) {
  const real = (s) => !isCopy(s, spreads);
  const quoted = spreads.stocks.filter(real).map((s) => ({ symbol: s.symbol, token: s.token, quote: s }));
  const unquoted = spreads.unquoted.filter(real).map((s) => ({ symbol: s.symbol, token: s.token, quote: null }));
  return [...quoted, ...unquoted].sort((a, b) => (a.symbol + a.token < b.symbol + b.token ? -1 : 1));
}

/**
 * Every stock on a ball that turns. Choosing one brings it to the front and opens its chart and routes.
 * @returns {{ el:HTMLElement[], draw:(spreads:Spreads) => void }} `draw` is called with every new answer.
 */
export function makeBall() {
  const grid = h("path");
  const outline = h("svg", { class: "ball", "aria-hidden": "true" }, grid);
  const orb = h("div", { class: "orb", role: "group", "aria-label": "Every stock. The arrow keys move between them." });
  const stage = h("div", { class: "stage" }, outline, orb);
  const tools = h("div", { class: "ring-tools" });
  const note = h("p", { class: "ring-note dim" });
  for (const el of [tools, stage, note]) el.own = true;

  const ball = new Ball(grid);
  /** @type {ReturnType<typeof cardsOf>} */
  let cards = [];
  let front = null;
  let paused = false;
  let over = false;
  let focused = false;
  let inView = false;
  let opened = false;
  /** Where the hand took hold, and where it was last. */
  let drag = null;
  let dragged = false;

  /** It stands still under the pointer, so that a card does not move away from a click. */
  function settle() {
    ball.drifting = inView && !ball.calm && !paused && !over && !focused && !opened;
    if (ball.radius > 0) wake(ball.step);
  }

  function pause(next) {
    paused = next;
    drawTools();
    settle();
  }

  function bring(i) {
    front = cards[i].token;
    drawTools();
    drawCards();
    ball.turnTo(ball.places[i]);
  }

  function drawTools() {
    fill(
      tools,
      select({
        id: "find-stock",
        label: "Find a stock",
        value: front ?? "",
        options: [{ value: "", text: "Choose one", disabled: true }, ...cards.map((c) => ({ value: c.token, text: c.symbol }))],
        onChange(token) {
          const i = cards.findIndex((c) => c.token === token);
          if (i < 0) return;
          pause(true); // Or it would drift away again.
          bring(i);
        },
      }),
      !ball.calm && button(paused ? "Turn the ball" : "Stop the ball", { onclick: () => pause(!paused) }),
    );
  }

  const frontAt = () =>
    Math.max(
      0,
      cards.findIndex((c) => c.token === front),
    );

  function drawCards() {
    const at = frontAt();
    fill(
      orb,
      cards.map((card, i) => cardOf(card, i, i === at)),
    );
    ball.cards = [...orb.children];
    if (ball.radius > 0) ball.draw();
  }

  function cardOf({ symbol, token, quote }, i, reachable) {
    const spread = bps(quote?.netSpreadBps ?? null);
    return h(
      "button",
      {
        key: token,
        type: "button",
        class: "card",
        "data-good": quote?.verdict === "PROFITABLE" ? "true" : null,
        "data-front": token === front ? "true" : null,
        tabindex: reachable ? "0" : "-1",
        title: symbol,
        "aria-label": `${symbol}, ${spread ? `net spread ${spread}` : "no spread"}, ${quote ? VERDICTS[quote.verdict].word : "no route"}. Open its chart and routes.`,
        onclick(e) {
          // The end of a drag is not a click. A key press (detail 0) always is one.
          if (dragged && e.detail > 0) return;
          const from = e.currentTarget.getBoundingClientRect();
          bring(i);
          opened = true;
          settle();
          openRoute(symbol, from, () => {
            opened = false;
            settle();
          });
        },
      },
      h("span", { class: "with-logo" }, stockLogo(symbol), h("span", { class: "ticker" }, symbol)),
      h(
        "span",
        { class: "more" },
        spread ? num({ value: BigInt(quote.netSpreadBps), text: spread, better: "down", width: 12 }) : h("span", { class: "none" }, "no spread"),
        quote ? verdictBadge(quote.verdict) : h("span", { class: "none" }, "no route"),
      ),
    );
  }

  function release() {
    drag = null;
    ball.held = false;
    wake(ball.step);
  }

  stage.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    dragged = false;
    ball.stop();
    ball.held = true;
    drag = { id: e.pointerId, touch: e.pointerType === "touch", x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, at: e.timeStamp, held: false };
  });
  stage.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || d.id !== e.pointerId) return;
    if (d.held) ball.pull(e.clientX - d.x, e.clientY - d.y, e.timeStamp - d.at);
    else {
      const dx = Math.abs(e.clientX - d.x0);
      const dy = Math.abs(e.clientY - d.y0);
      if (Math.hypot(dx, dy) < (d.touch ? TOUCH_SLOP : CLICK_SLOP)) return;
      if (d.touch && dy > dx * 1.15) return release(); // The page is being scrolled.
      stage.setPointerCapture(e.pointerId);
      d.held = true;
      dragged = true;
    }
    Object.assign(d, { x: e.clientX, y: e.clientY, at: e.timeStamp });
  });
  const onPointerEnd = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    // Held still before letting go, so there is nothing to carry on.
    if (e.type === "pointercancel" || e.timeStamp - drag.at > 60 || ball.calm) ball.stop();
    release();
  };
  stage.addEventListener("pointerup", onPointerEnd);
  stage.addEventListener("pointercancel", onPointerEnd);
  stage.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "touch") return;
    over = true;
    settle();
  });
  stage.addEventListener("pointerleave", () => {
    over = false;
    settle();
  });
  // Nothing in here may be selected or dragged as an image while it is turned.
  stage.addEventListener("dragstart", (e) => e.preventDefault());

  // One tab stop for the whole ball. The arrows walk through the cards and turn each to the front.
  stage.addEventListener("keydown", (e) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (by === undefined || cards.length === 0) return;
    e.preventDefault();
    const next = (frontAt() + by + cards.length) % cards.length;
    bring(next);
    ball.cards[next].focus({ preventScroll: true });
  });
  stage.addEventListener("focusin", (e) => {
    focused = true;
    settle();
    const i = ball.cards.indexOf(e.target);
    if (i >= 0 && cards[i].token !== front && e.target.matches(":focus-visible")) bring(i);
  });
  stage.addEventListener("focusout", () => {
    focused = false;
    settle();
  });

  new ResizeObserver(() => {
    ball.radius = radiusFor(stage.clientWidth, stage.clientHeight);
    const edge = outlineOf(ball.radius);
    for (const [name, value] of [
      ["width", edge * 2],
      ["height", edge * 2],
      ["viewBox", `${-edge} ${-edge} ${edge * 2} ${edge * 2}`],
    ]) {
      outline.setAttribute(name, value);
    }
    ball.draw();
    settle();
  }).observe(stage);
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    settle();
  }).observe(stage);
  withCalm((calm) => {
    ball.calm = calm;
    drawTools();
    settle();
  });

  return {
    el: [tools, stage, note],
    draw(spreads) {
      cards = cardsOf(spreads);
      if (ball.places.length !== cards.length) ball.places = fibonacciSphere(cards.length);
      drawTools();
      drawCards();
      note.textContent = `Each figure is the net spread against Wall Street when buying ${usd(spreads.usdSize)}, after the pool fee, price impact and gas. Below zero is cheaper on chain.`;
    },
  };
}
