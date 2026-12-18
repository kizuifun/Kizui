"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

/** How much of an element has to show before it is revealed. */
const SHOWN = 0.15;
const steps = Array.from({ length: 16 }, (_, i) => i / 100);

let observer: IntersectionObserver | null = null;
function reveals(): IntersectionObserver {
  return (observer ??= new IntersectionObserver(
    (entries, self) => {
      for (const e of entries) {
        // Something much taller than the screen can never show 15% of itself.
        const fillsHalf = e.rootBounds !== null && e.intersectionRect.height >= e.rootBounds.height / 2;
        if (e.intersectionRatio < SHOWN && !fillsHalf) continue;
        e.target.classList.add("in");
        self.unobserve(e.target);
      }
    },
    { threshold: steps },
  ));
}

/** Eases its content in, once, when it scrolls into view. Siblings follow one another. */
export function Reveal({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    reveals().observe(el);
    return () => reveals().unobserve(el);
  }, []);
  return (
    <div ref={ref} className={`rv ${className}`.trim()}>
      {children}
    </div>
  );
}

/** Words that arrive one by one. A word with a digit in it is simply there: numbers never animate in. */
export function Words({ text }: { text: string }) {
  return text.split(/\s+/).map((word, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className={/\d/.test(word) ? undefined : "word"}>{word}</span>
    </Fragment>
  ));
}

export function Kinetic({ text, as: Tag = "h1" }: { text: string; as?: "h1" | "h2" }) {
  return (
    <Tag>
      <Words text={text} />
    </Tag>
  );
}

/** In characters. Each has a class in kizui.css. */
export type NumWidth = 6 | 8 | 10 | 12 | 16;

interface NumProps {
  /** The exact value, only used to tell which way it moved. null when there is none. */
  readonly value: bigint | null;
  /** What is shown. Format it once, on the server. */
  readonly text: string;
  /** Which direction is good news. Nothing flashes without it. */
  readonly better?: "up" | "down";
  /** Width in characters. Choose the longest text the cell will ever hold. */
  readonly width?: NumWidth;
}

/** A number in a cell of fixed width. A change cross-fades in place and flashes the cell. */
export function Num({ value, text, better, width = 10 }: NumProps) {
  const [shown, setShown] = useState({ value, text, old: null as string | null, tone: "", change: 0 });
  if (shown.text !== text || shown.value !== value) {
    let tone = "";
    if (better && value !== null && shown.value !== null && value !== shown.value) {
      tone = value > shown.value === (better === "up") ? "good" : "bad";
    }
    setShown({ value, text, old: shown.text, tone, change: shown.change + 1 });
  }
  const changed = shown.change > 0;
  return (
    // The key restarts the animations when a second change lands during the first.
    <span key={shown.change} className={`num num-${width} ${shown.tone}`.trim()}>
      <span className={changed ? "new" : undefined}>{shown.text}</span>
      {changed && shown.old !== shown.text && (
        <span className="old" aria-hidden="true">
          {shown.old}
        </span>
      )}
    </span>
  );
}
