"use client";

import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import { Choice, Empty, Failed, Loading, Button } from "./components.tsx";
import type { History } from "./data.ts";
import { newYork, usd } from "./figures.ts";
import { pathOf, priceScaleOf, pricesOf } from "./line.ts";
import { StockLogo } from "./Logo.tsx";
import { REFRESH_MS } from "./site.ts";
import { useApi } from "./useApi.ts";

type Days = "1" | "7";
const DAYS: ReadonlyArray<readonly [Days, string]> = [
  ["1", "1 day"],
  ["7", "7 days"],
];

const at = (percent: number) => ({ "--at": `${percent}%` }) as CSSProperties;

/** Loads one stock's stored prices and draws them. */
export function PriceChart({ symbol }: { symbol: string }) {
  const [days, setDays] = useState<Days>("1");
  const { data, error, retry } = useApi<History>(`/api/history?${new URLSearchParams({ symbol, days })}`, REFRESH_MS * 2);
  return (
    <section className="price-chart" aria-label={`Price of ${symbol}`}>
      <div className="price-head">
        <span className="with-logo">
          <StockLogo symbol={symbol} />
          <strong className="ticker">{symbol}</strong>
        </span>
        <Choice label="Period" options={DAYS} value={days} onChange={setDays} />
      </div>
      {data ? (
        <PriceLine history={data} onRetry={retry} />
      ) : error?.code === "UNKNOWN_SYMBOL" ? (
        <Empty action={<Button onClick={retry}>Check again</Button>}>{`No snapshot has ever included ${symbol}, so there is no price to draw.`}</Empty>
      ) : error ? (
        <Failed title="The chart did not load" onRetry={retry}>
          {error.message}
        </Failed>
      ) : (
        <Loading what={`the price of ${symbol}`} rows={5} />
      )}
    </section>
  );
}

/** Two lines: what a share cost on chain after every cost, and what it cost on Wall Street. */
export function PriceLine({ history, onRetry }: { history: History; onRetry: () => void }) {
  const points = useMemo(() => pricesOf(history), [history]);
  const [near, setNear] = useState<number | null>(null);
  const scale = priceScaleOf(points);
  if (!scale) {
    return <Empty action={<Button onClick={onRetry}>Check again</Button>}>{`No price of ${history.symbol} was stored in this period.`}</Empty>;
  }

  const { x, y, highest, lowest } = scale;
  const shown = points[near ?? points.length - 1] ?? points.at(-1)!;
  const follow = (e: PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    const share = ((e.clientX - box.left) / box.width) * 100;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p) - share) < Math.abs(x(points[best]!) - share)) best = i;
    });
    setNear(best);
  };
  const [first, last] = [points[0]!, points.at(-1)!];

  return (
    <figure className="chart">
      <figcaption>
        <span className="key chain">On chain</span>
        <output className="figure">{usd(shown.chain.text) ?? "no price"}</output>
        <span className="key wall">
          Wall Street <span className="figure">{usd(shown.wall.text) ?? "no price"}</span>
        </span>
        <span className="dim figure">{newYork(shown.at)} New York</span>
      </figcaption>
      <div className="plot" onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setNear(null)}>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Price of ${history.symbol} from ${newYork(first.at)} to ${newYork(last.at)}. Highest ${usd(highest.text)}, lowest ${usd(lowest.text)}.`}
        >
          <path className="wall" d={pathOf(points, (p) => p.wall.value, x, y)} />
          <path className="spread" d={pathOf(points, (p) => p.chain.value, x, y)} />
          {near !== null && <path className="hair" d={`M${x(shown)} 0V100`} />}
        </svg>
        {near !== null && shown.chain.value !== null && (
          <span className="marker" style={{ ...at(x(shown)), "--down": `${y(shown.chain.value)}%` } as CSSProperties} />
        )}
        <span className="y figure" style={at(y(highest.value))}>
          {usd(highest.text)}
        </span>
        {lowest.value < highest.value && (
          <span className="y figure" style={at(y(lowest.value))}>
            {usd(lowest.text)}
          </span>
        )}
      </div>
      <div className="x figure dim">
        <span>{newYork(first.at)}</span>
        {last.t > first.t && <span>{newYork(last.at)}</span>}
      </div>
      <p className="dim">
        On chain is the price per share when buying {usd(history.usdSize)}, after the pool fee, price impact and gas. A reading is taken every five minutes and kept for seven days.
      </p>
    </figure>
  );
}
