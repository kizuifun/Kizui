"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import { Button, VerdictBadge } from "./components.tsx";
import { isCopy, type Spreads, type Stock } from "./data.ts";
import { bps } from "./figures.ts";
import { useReducedMotion } from "./frame.ts";
import { StockLogo } from "./Logo.tsx";
import { Num } from "./motion.tsx";
import { useRoutePanel } from "./RoutePanel.tsx";

const EVERY_MS = 2_400;
/** As many as are ever in view. They repeat after the last, so that the strip can run on into the first. */
const IN_VIEW = 4;

function Item({ stock, copy, opens, repeat = false }: { stock: Stock; copy: boolean; opens: ReturnType<typeof useRoutePanel>["opens"]; repeat?: boolean }) {
  return (
    <li aria-hidden={repeat || undefined}>
      <Link href={`/desk?symbol=${encodeURIComponent(stock.symbol)}`} tabIndex={repeat ? -1 : undefined} onClick={opens(stock.symbol)}>
        <span className="with-logo">
          <StockLogo symbol={stock.symbol} copy={copy} />
          <span className="ticker">{stock.symbol}</span>
        </span>
        {stock.netSpreadBps === null ? (
          <span className="dim">no spread</span>
        ) : (
          <Num value={BigInt(stock.netSpreadBps)} text={bps(stock.netSpreadBps)!} better="down" width={12} />
        )}
        <VerdictBadge verdict={stock.verdict} />
      </Link>
    </li>
  );
}

/** Every stock, one step at a time. With reduced motion it stands still and is scrolled by hand. */
export function Tape({ spreads }: { spreads: Spreads }) {
  const { stocks } = spreads;
  const { opens, panel } = useRoutePanel();
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const [at, setAt] = useState({ i: 0, jump: false });
  const byHand = reduced || stocks.length <= IN_VIEW;
  const running = !byHand && !paused && !held;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      if (!document.hidden) setAt(({ i }) => ({ i: i + 1, jump: false }));
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [running]);

  const items = stocks.map((s) => <Item key={s.token} stock={s} copy={isCopy(s, spreads)} opens={opens} />);
  if (byHand) {
    return (
      <div className="tape by-hand" tabIndex={0} role="region" aria-label="Every stock">
        <ul>{items}</ul>
        {panel}
      </div>
    );
  }
  return (
    <>
      <div
        className="tape"
        onPointerEnter={(e) => e.pointerType !== "touch" && setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        <ul
          className={at.jump ? "jump" : undefined}
          style={{ "--i": at.i } as CSSProperties}
          onTransitionEnd={(e) => {
            // On the repeats of the first few: step back to the real ones, unseen.
            if (e.target === e.currentTarget && at.i >= stocks.length) setAt({ i: 0, jump: true });
          }}
        >
          {items}
          {stocks.slice(0, IN_VIEW).map((s) => (
            <Item key={`again ${s.token}`} stock={s} copy={isCopy(s, spreads)} opens={opens} repeat />
          ))}
        </ul>
      </div>
      <div className="line">
        <Button onClick={() => setPaused(!paused)}>{paused ? "Run the tape" : "Pause the tape"}</Button>
      </div>
      {panel}
    </>
  );
}
