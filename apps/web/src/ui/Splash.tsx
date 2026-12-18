"use client";

import { useEffect, useRef, useState } from "react";
import { SPREADS_PATH } from "./data.ts";
import { Mark } from "./Mark.tsx";
import { firstAnswer } from "./useApi.ts";

const AT_LEAST_MS = 1_150;
const AT_MOST_MS = 9_000;
const FILL_MS = 260;
const FADE_MS = 600;
const CALM_FADE_MS = 140;

const FACES = [
  '500 1em "Space Grotesk"',
  '700 1em "Space Grotesk"',
  '400 1em "Inter"',
  '500 1em "Inter"',
  '600 1em "Inter"',
  '400 1em "IBM Plex Mono"',
  '500 1em "IBM Plex Mono"',
];

const after = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Once per page load. Coming back to the landing page from another one does not show it again. */
let shown = false;

/**
 * Covers the page until its fonts and first figures are in. The bar is the
 * share of those that have really arrived. Where no script runs, CSS hides it.
 */
export function Splash({ onDone }: { onDone: () => void }) {
  const [stage, setStage] = useState<"on" | "leaving" | "gone">(() => (shown ? "gone" : "on"));
  const bar = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (shown) {
      onDone();
      return;
    }
    let live = true;
    const fill = (share: number) => {
      if (live && bar.current) bar.current.style.transform = `scaleX(${share})`;
    };
    const assets = [...FACES.map((face) => document.fonts.load(face)), firstAnswer(SPREADS_PATH)];
    let landed = 0;
    const land = () => fill(++landed / assets.length);
    const all = assets.map((asset) => Promise.resolve<unknown>(asset).then(land, land));

    const run = async () => {
      await Promise.race([Promise.all([...all, after(AT_LEAST_MS)]), after(AT_MOST_MS)]);
      fill(1);
      await after(FILL_MS);
      if (!live) return;
      shown = true;
      setStage("leaving");
      onDone();
      await after(matchMedia("(prefers-reduced-motion: reduce)").matches ? CALM_FADE_MS : FADE_MS);
      if (live) setStage("gone");
    };
    void run();
    return () => {
      live = false;
    };
  }, [onDone]);

  if (stage === "gone") return null;
  return (
    <div className={stage === "on" ? "splash" : "splash leaving"} role="status">
      <Mark />
      <span className="progress">
        <span ref={bar} />
      </span>
      <span className="chain">Robinhood Chain 4663</span>
      <span className="sr-only">Loading</span>
    </div>
  );
}
