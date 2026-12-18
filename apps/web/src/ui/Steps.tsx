"use client";

import { useState, type CSSProperties } from "react";

const STEPS = [
  [
    "Read the pool",
    <>
      Every live pool, normalized by <span className="nowrap">on-chain</span> <span className="nowrap">ERC-8056</span> uiMultiplier.
    </>,
  ],
  ["Subtract reality", "Pool fee, price impact at your size, and gas."],
  ["Then compare", "What is left is the only number worth looking at. Often it is negative, and we say so."],
] as const;

function Arrow({ back = false }: { back?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="arrow">
      <path d={back ? "M14 8H2M7 3 2 8l5 5" : "M2 8h12M9 3l5 5-5 5"} fill="none" stroke="currentColor" />
    </svg>
  );
}

export function Steps() {
  const [at, setAt] = useState(0);
  return (
    <div className="steps">
      <ol className="track" style={at === 0 ? undefined : ({ "--i": at } as CSSProperties)}>
        {STEPS.map(([title, text], i) => (
          <li key={title} className={i === at ? "step now" : "step"} aria-hidden={i !== at || undefined}>
            <span className="number">0{i + 1}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
      <div className="step-controls">
        <button type="button" className="btn" aria-label="Previous step" disabled={at === 0} onClick={() => setAt(at - 1)}>
          <Arrow back />
        </button>
        <button type="button" className="btn" aria-label="Next step" disabled={at === STEPS.length - 1} onClick={() => setAt(at + 1)}>
          <Arrow />
        </button>
        <span className="sr-only" role="status">
          Step {at + 1} of {STEPS.length}: {STEPS[at]![0]}
        </span>
      </div>
    </div>
  );
}
