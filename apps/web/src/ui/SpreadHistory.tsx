"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AsOf } from "./AsOf.tsx";
import { Button, Choice, DataRows, Empty, Failed, Loading, Select } from "./components.tsx";
import { useChainStatus, useSpreads, type History } from "./data.ts";
import { bps, count, usd } from "./figures.ts";
import { StockLogo } from "./Logo.tsx";
import { PriceLine } from "./PriceChart.tsx";
import { REFRESH_MS } from "./site.ts";
import { SpreadLine } from "./SpreadLine.tsx";
import { useApi } from "./useApi.ts";
import { Window } from "./Window.tsx";

type Days = "1" | "7" | "30";
const DAYS: ReadonlyArray<readonly [Days, string]> = [
  ["1", "1 day"],
  ["7", "7 days"],
  ["30", "30 days"],
];
const WINDOW: Readonly<Record<Days, string>> = { "1": "day", "7": "7 days", "30": "30 days" };

function longestRun({ longestProfitableRunMinutes: minutes }: History["summary"]): string {
  if (minutes === null) return "none";
  if (minutes === "0") return "one snapshot";
  const m = BigInt(minutes);
  return m < 60n ? `${m} min` : m % 60n === 0n ? `${m / 60n} h` : `${m / 60n} h ${m % 60n} min`;
}

export function SpreadHistory({ symbol }: { symbol: string | null }) {
  const router = useRouter();
  const spreads = useSpreads();
  const [days, setDays] = useState<Days>("7");
  const symbols = spreads.data && [...new Set([...spreads.data.stocks, ...spreads.data.unquoted].map((s) => s.symbol))].sort();

  return (
    <main className="page">
      <h1 className={symbol ? "with-logo" : undefined}>
        {symbol && <StockLogo symbol={symbol} />}
        {symbol ? `${symbol} history` : "History"}
      </h1>
      <p className="lead">How often a gap was really there. A snapshot is taken every five minutes, each one net of every cost.</p>
      <Window title={symbol ? `${symbol} history` : "History"}>
        <div className="controls">
          <Select
            label="Stock"
            value={symbol ?? ""}
            disabled={!symbols}
            onChange={(e) => e.target.value && router.push(`/history/${encodeURIComponent(e.target.value)}`)}
          >
            {symbol === null && <option value="">{symbols ? "Choose a stock" : spreads.error ? "No stocks loaded" : "Loading stocks"}</option>}
            {symbol !== null && !symbols?.includes(symbol) && <option value={symbol}>{symbol}</option>}
            {symbols?.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          {symbol && <Choice label="Window" options={DAYS} value={days} onChange={setDays} />}
        </div>
        {symbol ? (
          <Series symbol={symbol} days={days} onWiden={() => setDays("30")} />
        ) : spreads.error && !spreads.data ? (
          <Failed title="The stock list did not load" onRetry={spreads.retry}>
            {spreads.error.message}
          </Failed>
        ) : null}
      </Window>
    </main>
  );
}

function Series({ symbol, days, onWiden }: { symbol: string; days: Days; onWiden: () => void }) {
  const history = useApi<History>(`/api/history?${new URLSearchParams({ symbol, days })}`, REFRESH_MS * 2);
  const chain = useChainStatus();
  const { data, error, retry } = history;

  if (data && data.summary.snapshots !== "0") {
    const { summary } = data;
    const total = count(summary.snapshots);
    return (
      <div className="stack">
        <h2 className="chart-title">Price per share</h2>
        <PriceLine history={data} onRetry={retry} />
        <h2 className="chart-title">Net spread</h2>
        <SpreadLine history={data} />
        <DataRows
          rows={[
            ["Profitable snapshots", summary.profitableSnapshots === "0" ? `none of ${total}` : `${count(summary.profitableSnapshots)} of ${total}`],
            ["Best net spread", bps(summary.bestNetSpreadBps) ?? "none read"],
            ["Longest profitable run", longestRun(summary)],
          ]}
        />
        <p className="dim">Each snapshot is for buying {usd(data.usdSize)}. A missing snapshot ends a run.</p>
        <AsOf from={history} newest />
      </div>
    );
  }
  if (data) {
    return (
      <Empty action={days === "30" ? <Button onClick={retry}>Check again</Button> : <Button onClick={onWiden}>Look back 30 days</Button>}>
        {`No snapshot of ${symbol} was stored in the last ${WINDOW[days]}.`}
      </Empty>
    );
  }
  if (error?.code === "UNKNOWN_SYMBOL" && chain.data) {
    return (
      <Empty action={<Button onClick={retry}>Check again</Button>}>
        {chain.data.newestSnapshot === null
          ? "The snapshot worker has not run yet, so there is no history for any stock."
          : `No snapshot has ever included ${symbol}, so there is no history to draw.`}
      </Empty>
    );
  }
  if (error && !(error.code === "UNKNOWN_SYMBOL" && chain.loading)) {
    return (
      <Failed title="The history did not load" onRetry={retry}>
        {error.message}
      </Failed>
    );
  }
  return <Loading what={`the history of ${symbol}`} rows={6} />;
}
