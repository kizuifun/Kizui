"use client";

import { useEffect, useRef } from "react";
import { sleep, useReducedMotion, wake } from "./frame.ts";

const WIDENS = "a, button:not(:disabled), [role='button'], .card";

/**
 * A ring that follows the pointer and widens over anything that can be
 * clicked. The system pointer stays: it is what people aim with, and it still
 * turns into a text cursor over a field.
 */
export function Cursor() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const ring = ref.current!;
    const at = { x: 0, y: 0 };
    const to = { x: 0, y: 0 };

    const step = (dt: number) => {
      const ease = reduced ? 1 : 1 - Math.exp(-dt / 45);
      at.x += (to.x - at.x) * ease;
      at.y += (to.y - at.y) * ease;
      const there = Math.hypot(to.x - at.x, to.y - at.y) < 0.1;
      if (there) Object.assign(at, to);
      ring.style.transform = `translate(${at.x}px, ${at.y}px)`;
      return !there;
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      Object.assign(to, { x: e.clientX, y: e.clientY });
      // It appears where the pointer is instead of flying in from the corner.
      if (!ring.classList.contains("on")) Object.assign(at, to);
      ring.classList.add("on");
      ring.classList.toggle("wide", e.target instanceof Element && e.target.closest(WIDENS) !== null);
      wake(step);
    };
    const onLeave = () => ring.classList.remove("on");

    addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      sleep(step);
      removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [reduced]);

  return <div ref={ref} className="cursor" aria-hidden="true" />;
}
