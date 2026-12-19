import { Reveal } from "./motion.tsx";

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

export function Steps() {
  return (
    <div className="cards">
      {STEPS.map(([title, text], i) => (
        <Reveal key={title}>
          <div className="glass">
            <span className="number">0{i + 1}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        </Reveal>
      ))}
    </div>
  );
}
