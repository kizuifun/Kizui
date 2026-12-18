"use client";

import { useEffect, useState } from "react";

const DOTS = 14;
const SECTIONS = [
  { id: "ring", name: "The gap", offset: 0 },
  { id: "tape", name: "Right now", offset: 31 },
  { id: "steps", name: "How it works", offset: 62 },
] as const;

/** Marks the section on screen: the one half of which shows, or that fills half of a screen it is taller than. */
export function Rail() {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const fillsHalf = e.rootBounds !== null && e.intersectionRect.height >= e.rootBounds.height / 2;
          if (e.intersectionRatio >= 0.5 || fillsHalf) setAt(SECTIONS.findIndex((s) => s.id === e.target.id));
        }
      },
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    );
    for (const { id } of SECTIONS) seen.observe(document.getElementById(id)!);
    return () => seen.disconnect();
  }, []);

  const { name, offset } = SECTIONS[at]!;
  const now = Math.round((offset / 100) * (DOTS - 1));
  return (
    <div className="rail" aria-hidden="true">
      {Array.from({ length: DOTS }, (_, i) => (
        <span key={i} className={i === now ? "dot now" : "dot"} />
      ))}
      <span className={`rail-label at-${offset}`}>{name}</span>
    </div>
  );
}
