"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { AsOf } from "./AsOf.tsx";
import { Button, Failed, Loading } from "./components.tsx";
import { useRouteQuote } from "./data.ts";
import { useReducedMotion } from "./frame.ts";
import { PriceChart } from "./PriceChart.tsx";
import { PoolTable, RouteVerdict } from "./Route.tsx";

const GROW_MS = 480;

/** For links to the desk: a plain click or Enter opens the stock's panel here instead. Any other click stays a link. */
export function useRoutePanel() {
  const [open, setOpen] = useState<{ readonly symbol: string; readonly from: DOMRect } | null>(null);
  const opens = (symbol: string) => (e: MouseEvent<HTMLElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setOpen({ symbol, from: e.currentTarget.getBoundingClientRect() });
  };
  return { opens, panel: open && <RoutePanel symbol={open.symbol} from={open.from} onClose={() => setOpen(null)} /> };
}

/** One stock's price and routes, growing out of whatever was chosen. */
export function RoutePanel({ symbol, from, onClose }: { symbol: string; from: DOMRect; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reduced = useReducedMotion();
  const quote = useRouteQuote({ symbol, usdSize: "2500", side: "buy", slippageBps: "50" });

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    if (reduced) return;
    // FLIP: it already sits in its last place, so play it in from the first.
    const to = el.getBoundingClientRect();
    const first = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
    const grow = el.animate([{ transform: first }, { transform: "none" }], { duration: GROW_MS, easing: "cubic-bezier(.2,.7,.2,1)" });
    const appear = el.firstElementChild!.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], GROW_MS);
    return () => {
      grow.cancel();
      appear.cancel();
    };
  }, [from, reduced]);

  return (
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label={`Price and routes of ${symbol}`}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div className="plate">
        <div className="lightbox-head">
          <h2>Price and routes</h2>
          <Button onClick={() => dialog.current?.close()}>Close</Button>
        </div>
        <PriceChart symbol={symbol} />
        {quote.data ? (
          <>
            <RouteVerdict quote={quote.data} />
            <PoolTable quote={quote.data} brief />
            <AsOf from={quote} />
          </>
        ) : quote.error ? (
          <Failed title="The routes did not load" onRetry={quote.retry}>
            {quote.error.message}
          </Failed>
        ) : (
          <Loading what={`routes for ${symbol}`} rows={5} />
        )}
        <div className="line">
          <Link className="btn primary" href={`/desk?symbol=${encodeURIComponent(symbol)}`}>
            Open on the desk
          </Link>
          <Link className="btn" href={`/history/${encodeURIComponent(symbol)}`}>
            See history
          </Link>
        </div>
      </div>
    </dialog>
  );
}
