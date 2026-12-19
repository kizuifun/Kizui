"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { VerdictBadge } from "./components.tsx";
import { isCopy, type Spreads } from "./data.ts";
import { bps } from "./figures.ts";
import { sleep, useReducedMotion, wake } from "./frame.ts";
import { Num } from "./motion.tsx";
import { StockLogo } from "./Logo.tsx";
import { useRoutePanel } from "./RoutePanel.tsx";
import { cardTransform, clearestAngle, fibonacciSphere, HEADLINE_DEPTH, radiusFor } from "./sphere.ts";

const TITLE = "Every stock, right now";
const DEG_PER_PX = 0.13;
const MAX_PITCH = 32;
const FRICTION = 0.94;
const STILL = 0.002;
const DOLLY_EASE = 0.075;
/** The share of the screen's height that scrolling takes to finish the dolly. */
const DOLLY_SCROLL = 0.16;
const IGNORE_RESIZE = 20;
const CLICK_SLOP = 6;
const TOUCH_SLOP = 10;
const FRAME_MS = 1000 / 60;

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

/**
 * The camera: where the ring is turned to and how fast it is turning. The
 * per-frame factors are for 60 frames a second and are scaled to the real one.
 */
class Camera {
  yaw = 0;
  pitch = 0;
  vYaw = 0;
  vPitch = 0;
  z = 0;
  radius = 0;
  held = false;
  /** Reduced motion: follow the hand, carry nothing on. */
  calm = true;
  world: HTMLElement | null = null;
  headline: HTMLElement | null = null;
  stage: HTMLElement | null = null;

  readonly step = (dt: number): boolean => {
    const frames = dt / FRAME_MS;
    if (!this.held) {
      this.yaw += this.vYaw * frames;
      this.pitch = clampPitch(this.pitch + this.vPitch * frames);
      const slow = (v: number) => (this.calm || Math.abs(v) < STILL ? 0 : v * FRICTION ** frames);
      this.vYaw = slow(this.vYaw);
      this.vPitch = slow(this.vPitch);
    }
    // From the moment the stage fills the lower half of the screen.
    const above = innerHeight / 2 - (this.stage?.getBoundingClientRect().top ?? innerHeight);
    const scrolled = Math.max(0, Math.min(1, above / (innerHeight * DOLLY_SCROLL)));
    const target = this.calm ? 0 : scrolled * Math.min(64, this.radius * 0.12);
    this.z += (target - this.z) * (this.calm ? 1 : 1 - (1 - DOLLY_EASE) ** frames);
    if (Math.abs(target - this.z) < 0.05) this.z = target;

    if (this.world) this.world.style.transform = `translateZ(${this.z}px) rotateY(${this.yaw}deg) rotateX(${this.pitch}deg)`;
    if (this.headline) {
      this.headline.style.transform = `rotateX(${-this.pitch}deg) rotateY(${-this.yaw}deg) translateZ(${this.radius * HEADLINE_DEPTH}px)`;
    }
    return this.vYaw !== 0 || this.vPitch !== 0 || this.z !== target;
  };

  turnTo(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = pitch;
    this.stop();
  }

  stop(): void {
    this.vYaw = 0;
    this.vPitch = 0;
  }

  /** The hand moved by this much over `ms`. */
  pull(yaw: number, pitch: number, ms: number): void {
    const frames = Math.max(1, ms / FRAME_MS);
    this.yaw += yaw;
    this.pitch = clampPitch(this.pitch + pitch);
    this.vYaw = yaw / frames;
    this.vPitch = pitch / frames;
  }
}

/** Every discovered stock on a sphere, with the headline standing inside it. */
export function Ring({ spreads }: { spreads: Spreads | null }) {
  const reduced = useReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const orb = useRef<HTMLDivElement>(null);
  const headline = useRef<HTMLHeadingElement>(null);
  const camera = useRef<Camera | null>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const aimedFor = useRef(0);
  const [radius, setRadius] = useState(0);
  const [front, setFront] = useState(0);
  const { opens, panel } = useRoutePanel();

  // By name, so that a refresh that reorders the spreads does not move a card.
  const cards = useMemo(() => {
    if (!spreads) return [];
    const quoted = spreads.stocks.map((s) => ({ symbol: s.symbol, token: s.token as string, copy: isCopy(s, spreads), quote: s }));
    const unquoted = spreads.unquoted.map((s) => ({ symbol: s.symbol, token: s.token as string, copy: isCopy(s, spreads), quote: null }));
    return [...quoted, ...unquoted].sort((a, b) => (a.symbol + a.token < b.symbol + b.token ? -1 : 1));
  }, [spreads]);
  const places = useMemo(() => fibonacciSphere(cards.length), [cards.length]);

  useLayoutEffect(() => {
    let seen = { width: 0, height: 0 };
    const measure = () => {
      const now = { width: innerWidth, height: innerHeight };
      // A phone's address bar coming and going is not a new screen.
      if (Math.abs(now.width - seen.width) < IGNORE_RESIZE && Math.abs(now.height - seen.height) < IGNORE_RESIZE) return;
      seen = now;
      setRadius(radiusFor(now.width, now.height));
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);

  useLayoutEffect(() => {
    if (radius === 0) return;
    const cam = (camera.current ??= new Camera());
    cam.stage = stage.current;
    cam.world = world.current;
    cam.headline = headline.current;
    cam.radius = radius;
    cam.calm = reduced;
    const elements = [...orb.current!.children] as HTMLElement[];
    elements.forEach((el, i) => {
      el.style.transform = cardTransform(places[i]!, radius);
    });
    const card = elements[0];
    if (card && aimedFor.current !== places.length) {
      const words = headline.current!.firstElementChild as HTMLElement;
      const start = clearestAngle(
        places,
        radius,
        { width: words.offsetWidth, height: words.offsetHeight },
        { width: card.offsetWidth, height: card.offsetHeight },
      );
      cam.turnTo(start.yaw, start.pitch);
      aimedFor.current = places.length;
    }
    cam.step(0);
    const onScroll = () => wake(cam.step);
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    return () => {
      removeEventListener("scroll", onScroll);
      sleep(cam.step);
    };
  }, [places, radius, reduced]);

  // Nothing in here may be selected or dragged as an image while it is turned.
  useEffect(() => {
    const el = stage.current!;
    const refuse = (e: Event) => e.preventDefault();
    el.addEventListener("dragstart", refuse);
    return () => el.removeEventListener("dragstart", refuse);
  }, []);

  const onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary || e.button !== 0) return;
    dragged.current = false;
    camera.current?.stop();
    drag.current = {
      id: e.pointerId,
      touch: e.pointerType === "touch",
      x0: e.clientX,
      y0: e.clientY,
      x: e.clientX,
      y: e.clientY,
      at: e.timeStamp,
      held: false,
    };
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    const cam = camera.current;
    if (!d || !cam || d.id !== e.pointerId) return;
    if (!d.held) {
      const dx = Math.abs(e.clientX - d.x0);
      const dy = Math.abs(e.clientY - d.y0);
      if (Math.hypot(dx, dy) < (d.touch ? TOUCH_SLOP : CLICK_SLOP)) return;
      if (d.touch && dy > dx * 1.15) {
        drag.current = null; // The page is being scrolled.
        return;
      }
      stage.current!.setPointerCapture(e.pointerId);
      d.held = true;
      cam.held = true;
      dragged.current = true;
    } else {
      cam.pull((e.clientX - d.x) * DEG_PER_PX, -(e.clientY - d.y) * DEG_PER_PX, e.timeStamp - d.at);
      wake(cam.step);
    }
    d.x = e.clientX;
    d.y = e.clientY;
    d.at = e.timeStamp;
  };

  const onPointerEnd = (e: PointerEvent) => {
    const d = drag.current;
    const cam = camera.current;
    if (!d || !cam || d.id !== e.pointerId) return;
    drag.current = null;
    cam.held = false;
    // Held still before letting go, so there is nothing to carry on.
    if (e.type === "pointercancel" || e.timeStamp - d.at > 60 || reduced) cam.stop();
    wake(cam.step);
  };

  // One tab stop for the whole ring. The arrows walk through the cards and turn each to the front.
  const onKeyDown = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const cam = camera.current;
    if (by === undefined || !cam || cards.length === 0) return;
    e.preventDefault();
    const next = (front + by + cards.length) % cards.length;
    setFront(next);
    cam.turnTo(-places[next]!.lon, 0);
    wake(cam.step);
    (orb.current!.children[next] as HTMLElement).focus({ preventScroll: true });
  };

  return (
    <>
      {/* On a phone the cards cover the words inside the sphere, so they stand above it. CSS shows one of the two. */}
      <h2 className="ring-title">{TITLE}</h2>
      <div
        ref={stage}
        className="stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
      >
        <div id="world" ref={world}>
          <div id="orb" ref={orb} role="group" aria-label="Every stock. The arrow keys move between them.">
            {cards.map(({ symbol, token, copy, quote }, i) => (
              <button
                key={token}
                type="button"
                className={quote?.verdict === "PROFITABLE" ? "card good" : "card"}
                tabIndex={i === front ? 0 : -1}
                onClick={(e) => {
                  // The end of a drag is not a click. A key press (detail 0) always is one.
                  if (dragged.current && e.detail > 0) return;
                  setFront(i);
                  opens(symbol)(e);
                }}
              >
                <span className="face">
                  <span className="with-logo">
                    <StockLogo symbol={symbol} copy={copy} />
                    <span className="ticker">{symbol}</span>
                  </span>
                  {quote?.netSpreadBps != null ? (
                    <Num value={BigInt(quote.netSpreadBps)} text={bps(quote.netSpreadBps)!} better="down" width={12} />
                  ) : (
                    <span className="none">no spread</span>
                  )}
                  {quote ? <VerdictBadge verdict={quote.verdict} /> : <span className="none">no route</span>}
                </span>
              </button>
            ))}
          </div>
          <h2 ref={headline} className="ring-words">
            <span>{TITLE}</span>
          </h2>
        </div>
      </div>
      {panel}
    </>
  );
}
