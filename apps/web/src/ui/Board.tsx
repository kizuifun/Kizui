"use client";

import Link from "next/link";
import { useState } from "react";
import { DataRows, Failed, Loading, VerdictBadge } from "./components.tsx";
import { isCopy, type Spreads, type Stock } from "./data.ts";
import { amount, bps, count, feeTier, usd } from "./figures.ts";
import { StockLogo } from "./Logo.tsx";
import { Num } from "./motion.tsx";
import { PriceChart } from "./PriceChart.tsx";
import type { useApi } from "./useApi.ts";
import { FILTERS, NOTHING, VERDICTS, type Filter } from "./verdict.ts";
import { Window } from "./Window.tsx";

const none = (why: string) => <span className="dim">{why}</span>;

/** Every stock in one window: the verdicts on the left, the stocks in the middle, the chosen one on the right. */
export function Board({ spreads: { data, error, retry } }: { spreads: ReturnType<typeof useApi<Spreads>> }) {
  const [filter, setFilter] = useState<Filter>("ALL");
  const [chosen, setChosen] = useState<string | null>(null);

  const stocks = data?.stocks ?? [];
  const of = (f: Filter) => (f === "ALL" ? stocks : stocks.filter((s) => s.verdict === f));
  const listed = of(filter);
  // A refresh keeps the choice, unless that stock has left the list.
  const stock = listed.find((s) => s.token === chosen) ?? listed[0];

  return (
    <Window title="Every stock, right now" flush>
      {data ? (
        <div className="board">
          <div className="board-side">
            <Link href="/desk" className="btn primary">
              Open the desk
            </Link>
            <div className="board-filters" role="group" aria-label="Show">
              {FILTERS.map(([f, name]) => (
                <button key={f} type="button" aria-pressed={f === filter} onClick={() => setFilter(f)}>
                  {name} <span className="figure">{count(of(f).length)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="board-list">
            {listed.length > 0 ? (
              <ul>
                {listed.map((s) => (
                  <li key={s.token}>
                    <Row stock={s} copy={isCopy(s, data)} chosen={s === stock} onChoose={() => setChosen(s.token)} />
                  </li>
                ))}
              </ul>
            ) : (
              <p>{filter === "ALL" ? "No stock could be quoted at this size." : NOTHING[filter]}</p>
            )}
          </div>
          <div className="board-reader">{stock && <Reader stock={stock} size={data.usdSize} />}</div>
        </div>
      ) : (
        <div className="window-body">
          {error ? (
            <Failed title="The spreads did not load" onRetry={retry}>
              {error.message}
            </Failed>
          ) : (
            <Loading what="spreads" rows={8} />
          )}
        </div>
      )}
    </Window>
  );
}

function Row({ stock, copy, chosen, onChoose }: { stock: Stock; copy: boolean; chosen: boolean; onChoose: () => void }) {
  return (
    <button type="button" aria-pressed={chosen} onClick={onChoose}>
      <span className="with-logo">
        <StockLogo symbol={stock.symbol} copy={copy} />
        <strong>{stock.symbol}</strong>
      </span>
      {stock.netSpreadBps === null ? (
        none("no spread")
      ) : (
        <Num value={BigInt(stock.netSpreadBps)} text={bps(stock.netSpreadBps)!} better="down" width={12} />
      )}
      <small>Net price {usd(stock.netPricePerShare) ?? "unknown"}</small>
      <small>{VERDICTS[stock.verdict].word}</small>
    </button>
  );
}

function Reader({ stock, size }: { stock: Stock; size: Spreads["usdSize"] }) {
  const symbol = encodeURIComponent(stock.symbol);
  return (
    <>
      <div className="board-head">
        <h3>Price</h3>
        <VerdictBadge verdict={stock.verdict} />
      </div>
      <PriceChart key={stock.symbol} symbol={stock.symbol} />
      <p className="panel">{VERDICTS[stock.verdict].sentence}</p>
      <DataRows
        rows={[
          ["Net spread", bps(stock.netSpreadBps) ?? none("no spread")],
          ["Net price per share", usd(stock.netPricePerShare) ?? none("no price")],
          ["Wall Street", usd(stock.wallStPrice) ?? none("no price")],
          ["Left after selling straight back", usd(stock.roundTripUsd, 2, true) ?? none("no way out")],
          ["Fee tier", feeTier(stock.bestFeeTier)],
          ["Multiplier", amount(stock.uiMultiplier, 6) ?? none("unread")],
        ]}
      />
      <p className="dim">Buying {usd(size)} through its best pool.</p>
      <div className="line">
        <Link className="btn primary" href={`/desk?symbol=${symbol}`}>
          Open on the desk
        </Link>
        <Link className="btn" href={`/history/${symbol}`}>
          See history
        </Link>
      </div>
    </>
  );
}
