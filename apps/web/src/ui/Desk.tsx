"use client";

import { parseFixed } from "@kizui/sdk";
import { useEffect, useMemo, useState } from "react";
import { AsOf } from "./AsOf.tsx";
import { Choice, Failed, Field, Loading, Select } from "./components.tsx";
import { useRouteQuote, useSpreads, type RouteRequest } from "./data.ts";
import { PriceChart } from "./PriceChart.tsx";
import { PoolTable, RouterCall, RouteVerdict } from "./Route.tsx";
import { Execute, TradeProgress, useTrade } from "./Trade.tsx";
import { Window } from "./Window.tsx";

const MIN_SIZE_E6 = 10_000_000n;
const MAX_SIZE_E6 = 500_000_000_000n;
/** Long enough to finish typing a number. */
const SETTLE_MS = 400;

function sizeProblem(text: string): string | undefined {
  const size = parseFixed(text, 6);
  if (size === null) return "Enter a plain number, such as 2500.";
  if (size < MIN_SIZE_E6) return "The smallest size is 10 dollars.";
  if (size > MAX_SIZE_E6) return "The largest size is 500000 dollars.";
  return undefined;
}

function slippageProblem(text: string): string | undefined {
  const bps = /^\d{1,5}$/.test(text) ? BigInt(text) : 0n;
  return bps >= 1n && bps <= 1000n ? undefined : "Enter a whole number from 1 to 1000.";
}

function useSettled<T>(value: T): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

export function Desk({ asked, askedSide }: { asked: string | null; askedSide: "buy" | "sell" }) {
  const spreads = useSpreads();
  const [chosen, setChosen] = useState(asked);
  const [size, setSize] = useState("2500");
  const [side, setSide] = useState(askedSide);
  const [slippage, setSlippage] = useState("50");
  const trade = useTrade();

  const symbols = useMemo(
    () => spreads.data && [...new Set([...spreads.data.stocks, ...spreads.data.unquoted].map((s) => s.symbol))].sort(),
    [spreads.data],
  );
  // Nothing asked for: start from the stock with the lowest net spread.
  const symbol = chosen ?? spreads.data?.stocks[0]?.symbol ?? null;
  const [badSize, badSlippage] = [sizeProblem(size), slippageProblem(slippage)];

  const key = symbol === null || badSize || badSlippage ? null : JSON.stringify({ symbol, usdSize: size, side, slippageBps: slippage });
  const settled = useSettled(key);
  const quote = useRouteQuote(settled === null ? null : (JSON.parse(settled) as RouteRequest));
  // While the form and the request differ, the last answer is not about what is on the form.
  const current = key === settled ? quote.data : null;

  return (
    <main className="page">
      <h1>Desk</h1>
      <p className="lead">Pick a stock and a size. Every pool that trades it is quoted at exactly that size.</p>

      <Window title="Desk">
        <form className="controls" onSubmit={(e) => e.preventDefault()}>
          <Select label="Stock" value={symbol ?? ""} onChange={(e) => setChosen(e.target.value)} disabled={!symbols}>
            {symbol === null && <option value="">{spreads.error ? "No stocks loaded" : "Loading stocks"}</option>}
            {symbol !== null && !symbols?.includes(symbol) && <option value={symbol}>{symbol}</option>}
            {symbols?.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Field label="Size in US dollars" figures value={size} onChange={(e) => setSize(e.target.value.trim())} hint="From 10 to 500000" {...(badSize && { error: badSize })} />
          <Choice
            label="Side"
            value={side}
            onChange={setSide}
            options={[
              ["buy", "Buy"],
              ["sell", "Sell"],
            ]}
          />
          <Field label="Slippage in basis points" figures value={slippage} onChange={(e) => setSlippage(e.target.value.trim())} hint="50 is half a percent" {...(badSlippage && { error: badSlippage })} />
        </form>
        <div className="stack">
          <TradeProgress progress={trade.progress} onClear={trade.clear} />
          <div aria-live="polite">
            {current ? (
              <Execute quote={current} busy={trade.progress.at === "busy"} onSend={(q) => void trade.send(q)} />
            ) : symbol === null && spreads.error ? (
              <Failed title="The stock list did not load" onRetry={spreads.retry}>
                {spreads.error.message}
              </Failed>
            ) : badSize || badSlippage ? (
              <p className="dim">Fix the field marked above to get a quote.</p>
            ) : quote.error && key === settled ? (
              <Failed title="The quote did not load" onRetry={quote.retry}>
                {quote.error.message}
              </Failed>
            ) : (
              <Loading what="the quote" rows={5} />
            )}
          </div>
          {symbol !== null && <PriceChart key={symbol} symbol={symbol} />}
          {current && (
            <>
              <RouteVerdict quote={current} />
              <PoolTable quote={current} />
              <AsOf from={quote} />
              <RouterCall quote={current} />
            </>
          )}
        </div>
      </Window>
    </main>
  );
}
