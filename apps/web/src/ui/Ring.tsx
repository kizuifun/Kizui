"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { Button, Select, VerdictBadge } from "./components.tsx";
import { isCopy, type Spreads } from "./data.ts";
import { bps, usd } from "./figures.ts";
import { sleep, useReducedMotion, wake } from "./frame.ts";
import { StockLogo } from "./Logo.tsx";
import { Num } from "./motion.tsx";
import { useRoutePanel } from "./RoutePanel.tsx";
import { cameraFor, DEG, fibonacciSphere, gridPath, HORIZON, nearestTurn, outlineOf, radiusFor, type Place } from "./sphere.ts";
import { VERDICTS } from "./verdict.ts";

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

interface Drag {
  readonly id: number;
  readonly touch: boolean;
  readonly x0: number;
  readonly y0: number;
  x: number;
  y: number;
  at: number;
  held: boolean;
}

const clampPitch = (deg: number) => Math.max(-MAX_PITCH, Math.min(MAX_PITCH, deg));

/** Where the ball is turned to, how fast it is turning, and the elements it moves. */
class Ball {
  yaw = 0;
  pitch = 12;
  vYaw = 0;
  vPitch = 0;
  aim: { readonly yaw: number; readonly pitch: number } | null = null;
  held = false;
  drifting = false;
  /** Reduced motion: follow the hand, carry nothing on. */
  calm = true;
  radius = 0;
  places: readonly Place[] = [];
  cards: readonly HTMLElement[] = [];
  grid: SVGPathElement | null = null;

  readonly step = (dt: number): boolean => {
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

  draw(): void {
    const see = cameraFor(this.radius, this.yaw, this.pitch);
    this.cards.forEach((card, i) => {
      const { x, y, z } = see(this.places[i]!);
      const depth = (z - HORIZON) / (1 - HORIZON);
      const seen = depth > 0;
      card.classList.toggle("away", !seen);
      if (!seen) {
        // Hidden and not removed, so that the keyboard can still reach it and bring it round.
        card.style.opacity = "0";
        return;
      }
      const written = z > (card.classList.contains("written") ? WRITTEN_UNTIL : WRITTEN_FROM);
      card.classList.toggle("written", written);
      card.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(written ? 0.5 + 0.5 * z : 0.7 + 0.3 * depth).toFixed(3)})`;
      card.style.opacity = Math.min(1, 0.25 + depth * 3).toFixed(2);
      card.style.zIndex = String(Math.round(z * 1000));
    });
    this.grid?.setAttribute("d", gridPath(see));
  }

  /** Brings a place to the front. */
  turnTo(p: Place): void {
    this.stop();
    this.aim = { yaw: nearestTurn(this.yaw, -p.lon), pitch: clampPitch(p.lat) };
    wake(this.step);
  }

  stop(): void {
    this.aim = null;
    this.vYaw = 0;
    this.vPitch = 0;
  }

  /** The hand moved by this many pixels over `ms`. What is under it stays under it. */
  pull(dx: number, dy: number, ms: number): void {
    const frames = Math.max(1, ms / FRAME_MS);
    const [yaw, pitch] = [(dx / this.radius) * DEG * 0.7, (dy / this.radius) * DEG * 0.7];
    this.yaw += yaw;
    this.pitch = clampPitch(this.pitch + pitch);
    this.vYaw = yaw / frames;
    this.vPitch = pitch / frames;
    wake(this.step);
  }
}

/** Every stock on a ball that turns. Choosing one brings it to the front and opens its chart and routes. */
export function Ring({ spreads }: { spreads: Spreads }) {
  const reduced = useReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const orb = useRef<HTMLDivElement>(null);
  const grid = useRef<SVGPathElement>(null);
  const ball = useRef<Ball | null>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const [radius, setRadius] = useState(0);
  const [front, setFront] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const [inView, setInView] = useState(false);
  const { opens, panel } = useRoutePanel();

  // By name, so that a refresh that reorders the spreads does not move a card. A token that only
  // shares a ticker is left out: the chart and the routes behind its card would be the other one's.
  const cards = useMemo(() => {
    const quoted = spreads.stocks.filter((s) => !isCopy(s, spreads)).map((s) => ({ symbol: s.symbol, token: s.token as string, quote: s }));
    const unquoted = spreads.unquoted.filter((s) => !isCopy(s, spreads)).map((s) => ({ symbol: s.symbol, token: s.token as string, quote: null }));
    return [...quoted, ...unquoted].sort((a, b) => (a.symbol + a.token < b.symbol + b.token ? -1 : 1));
  }, [spreads]);
  const places = useMemo(() => fibonacciSphere(cards.length), [cards.length]);
  const at = Math.max(0, cards.findIndex((c) => c.token === front));

  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => setRadius(radiusFor(el.clientWidth, el.clientHeight));
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    const view = new IntersectionObserver(([entry]) => setInView(entry!.isIntersecting));
    view.observe(el);
    return () => {
      size.disconnect();
      view.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    if (radius === 0) return;
    const b = (ball.current ??= new Ball());
    b.radius = radius;
    b.places = places;
    b.cards = [...orb.current!.children] as HTMLElement[];
    b.grid = grid.current;
    b.calm = reduced;
    b.draw();
    return () => sleep(b.step);
  }, [cards, places, radius, reduced]);

  // It stands still under the pointer, so that a card does not move away from a click.
  const drifting = inView && !reduced && !paused && !over && !focused && panel === null;
  useEffect(() => {
    const b = ball.current;
    if (!b || radius === 0) return;
    b.drifting = drifting;
    wake(b.step);
  }, [drifting, cards, places, radius, reduced]);

  // Nothing in here may be selected or dragged as an image while it is turned.
  useEffect(() => {
    const el = stage.current!;
    const refuse = (e: Event) => e.preventDefault();
    el.addEventListener("dragstart", refuse);
    return () => el.removeEventListener("dragstart", refuse);
  }, []);

  const bring = useCallback(
    (i: number) => {
      setFront(cards[i]!.token);
      ball.current?.turnTo(places[i]!);
    },
    [cards, places],
  );

  const onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary || e.button !== 0) return;
    dragged.current = false;
    ball.current?.stop();
    drag.current = { id: e.pointerId, touch: e.pointerType === "touch", x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, at: e.timeStamp, held: false };
    if (ball.current) ball.current.held = true;
  };

  const release = () => {
    drag.current = null;
    const b = ball.current;
    if (!b) return;
    b.held = false;
    wake(b.step);
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.held) {
      const dx = Math.abs(e.clientX - d.x0);
      const dy = Math.abs(e.clientY - d.y0);
      if (Math.hypot(dx, dy) < (d.touch ? TOUCH_SLOP : CLICK_SLOP)) return;
      if (d.touch && dy > dx * 1.15) return release(); // The page is being scrolled.
      stage.current!.setPointerCapture(e.pointerId);
      d.held = true;
      dragged.current = true;
    } else ball.current?.pull(e.clientX - d.x, e.clientY - d.y, e.timeStamp - d.at);
    d.x = e.clientX;
    d.y = e.clientY;
    d.at = e.timeStamp;
  };

  const onPointerEnd = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    // Held still before letting go, so there is nothing to carry on.
    if (e.type === "pointercancel" || e.timeStamp - d.at > 60 || reduced) ball.current?.stop();
    release();
  };

  // One tab stop for the whole ball. The arrows walk through the cards and turn each to the front.
  const onKeyDown = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (by === undefined || cards.length === 0) return;
    e.preventDefault();
    const next = (at + by + cards.length) % cards.length;
    bring(next);
    (orb.current!.children[next] as HTMLElement).focus({ preventScroll: true });
  };

  const onFocus = (e: FocusEvent<HTMLElement>) => {
    setFocused(true);
    const i = [...orb.current!.children].indexOf(e.target);
    if (i >= 0 && e.target.matches(":focus-visible")) bring(i);
  };

  const outline = outlineOf(radius);
  return (
    <>
      <div className="ring-tools">
        <Select
          label="Find a stock"
          value={front ?? ""}
          onChange={(e) => {
            const i = cards.findIndex((c) => c.token === e.target.value);
            if (i < 0) return;
            setPaused(true); // Or it would drift away again.
            bring(i);
          }}
        >
          <option value="" disabled>
            Choose one
          </option>
          {cards.map((c) => (
            <option key={c.token} value={c.token}>
              {c.symbol}
            </option>
          ))}
        </Select>
        {!reduced && <Button onClick={() => setPaused(!paused)}>{paused ? "Turn the ball" : "Stop the ball"}</Button>}
      </div>
      <div
        ref={stage}
        className="stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerEnter={(e) => e.pointerType !== "touch" && setOver(true)}
        onPointerLeave={() => setOver(false)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={() => setFocused(false)}
      >
        <svg className="ball" aria-hidden="true" width={outline * 2} height={outline * 2} viewBox={`${-outline} ${-outline} ${outline * 2} ${outline * 2}`}>
          <path ref={grid} />
        </svg>
        <div ref={orb} className="orb" role="group" aria-label="Every stock. The arrow keys move between them.">
          {cards.map(({ symbol, token, quote }, i) => {
            const spread = bps(quote?.netSpreadBps ?? null);
            return (
              <button
                key={token}
                type="button"
                className="card"
                data-good={quote?.verdict === "PROFITABLE" || undefined}
                data-front={token === front || undefined}
                tabIndex={i === at ? 0 : -1}
                title={symbol}
                aria-label={`${symbol}, ${spread ? `net spread ${spread}` : "no spread"}, ${quote ? VERDICTS[quote.verdict].word : "no route"}. Open its chart and routes.`}
                onClick={(e) => {
                  // The end of a drag is not a click. A key press (detail 0) always is one.
                  if (dragged.current && e.detail > 0) return;
                  bring(i);
                  opens(symbol)(e);
                }}
              >
                <span className="with-logo">
                  <StockLogo symbol={symbol} />
                  <span className="ticker">{symbol}</span>
                </span>
                <span className="more">
                  {quote?.netSpreadBps != null ? (
                    <Num value={BigInt(quote.netSpreadBps)} text={spread!} better="down" width={12} />
                  ) : (
                    <span className="none">no spread</span>
                  )}
                  {quote ? <VerdictBadge verdict={quote.verdict} /> : <span className="none">no route</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <p className="ring-note dim">
        Each figure is the net spread against Wall Street when buying {usd(spreads.usdSize)}, after the pool fee, price impact and gas. Below zero is cheaper on chain.
      </p>
      {panel}
    </>
  );
}
