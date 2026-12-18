"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AsOf } from "./AsOf.tsx";
import { Button, Choice, Empty, Failed, Loading, Select, Table, VerdictBadge, type Column } from "./components.tsx";
import { useSpreads, type Stock } from "./data.ts";
import { amount, bps, exact, feeTier, usd } from "./figures.ts";
import { Num } from "./motion.tsx";

type Verdict = Stock["verdict"];
type Filter = Verdict | "ALL";

const none = (why: string) => <span className="dim">{why}</span>;
const RANK: Readonly<Record<Verdict, bigint>> = { PROFITABLE: 0n, MARGINAL: 1n, NOT_PROFITABLE: 2n, UNPRICED: 3n };

const KEYS = {
  symbol: { head: "Stock", of: (s: Stock) => s.symbol },
  wall: { head: "Wall Street", of: (s: Stock) => exact(s.wallStPrice) },
  net: { head: "Net price", of: (s: Stock) => exact(s.netPricePerShare) },
  spread: { head: "Net spread", of: (s: Stock) => exact(s.netSpreadBps) },
  trip: { head: "Round trip", of: (s: Stock) => exact(s.roundTripUsd) },
  fee: { head: "Fee tier", of: (s: Stock) => BigInt(s.bestFeeTier) },
  multiplier: { head: "Multiplier", of: (s: Stock) => exact(s.uiMultiplier) },
  verdict: { head: "Verdict", of: (s: Stock) => RANK[s.verdict] },
} as const;
type Key = keyof typeof KEYS;

/** Whatever has no value goes last, in both directions. */
function sorted(stocks: readonly Stock[], key: Key, down: boolean): Stock[] {
  const of: (s: Stock) => bigint | string | null = KEYS[key].of;
  return [...stocks].sort((a, b) => {
    const [x, y] = [of(a), of(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * (down ? -1 : 1);
  });
}

const FILTERS: ReadonlyArray<readonly [Filter, string]> = [
  ["ALL", "All"],
  ["PROFITABLE", "Profitable"],
  ["MARGINAL", "Marginal"],
  ["NOT_PROFITABLE", "Not profitable"],
  ["UNPRICED", "Unpriced"],
];

const NOTHING: Readonly<Record<Verdict, string>> = {
  PROFITABLE: "No stock is profitable right now: after the pool fee, price impact and gas, none is cheaper than Wall Street with a way back out.",
  MARGINAL: "No stock is marginal right now.",
  NOT_PROFITABLE: "Every stock with a price is cheaper than Wall Street right now.",
  UNPRICED: "Every stock has a Wall Street price right now.",
};

export function Dislocations() {
  const spreads = useSpreads();
  const { data, error, retry } = spreads;
  const [filter, setFilter] = useState<Filter>("ALL");
  const [{ key, down }, setSort] = useState<{ key: Key; down: boolean }>({ key: "spread", down: false });

  const rows = useMemo(
    () => (data ? sorted(filter === "ALL" ? data.stocks : data.stocks.filter((s) => s.verdict === filter), key, down) : []),
    [data, filter, key, down],
  );

  const column = (k: Key, rest: Omit<Column<Stock>, "head">): Column<Stock> => ({
    head: KEYS[k].head,
    onSort: () => setSort({ key: k, down: k === key ? !down : false }),
    sorted: k === key ? (down ? "descending" : "ascending") : undefined,
    ...rest,
  });
  const columns = [
    column("symbol", { cell: (s) => <Link href={`/desk?symbol=${encodeURIComponent(s.symbol)}`}>{s.symbol}</Link> }),
    column("wall", { numeric: 10, cell: (s) => usd(s.wallStPrice) ?? none("no price") }),
    column("net", { numeric: 10, cell: (s) => usd(s.netPricePerShare) ?? none("no price") }),
    column("spread", {
      numeric: 12,
      cell: (s) =>
        s.netSpreadBps === null ? none("no spread") : <Num value={BigInt(s.netSpreadBps)} text={bps(s.netSpreadBps)!} better="down" width={12} />,
    }),
    column("trip", { numeric: 10, cell: (s) => usd(s.roundTripUsd, 2, true) ?? none("no way out") }),
    column("fee", { numeric: 6, cell: (s) => feeTier(s.bestFeeTier) }),
    column("multiplier", { numeric: 8, cell: (s) => amount(s.uiMultiplier, 6) ?? none("unread") }),
    column("verdict", { cell: (s) => <VerdictBadge verdict={s.verdict} /> }),
  ];

  return (
    <main className="page">
      <h1>Dislocations</h1>
      <p className="lead">How far every stock on the chain is from Wall Street, after every cost. A negative spread is cheaper on chain.</p>
      {data ? (
        <div className="stack">
          <div className="controls filters">
            <Choice label="Show" options={FILTERS} value={filter} onChange={setFilter} />
            <div className="sort-by">
              <Select label="Sort by" value={key} onChange={(e) => setSort({ key: e.target.value as Key, down: false })}>
                {Object.entries(KEYS).map(([k, { head }]) => (
                  <option key={k} value={k}>
                    {head}
                  </option>
                ))}
              </Select>
              <Button onClick={() => setSort({ key, down: !down })}>{down ? "Highest first" : "Lowest first"}</Button>
            </div>
          </div>
          {rows.length > 0 ? (
            <Table caption={`Buying ${usd(data.usdSize)} of each stock through its best pool.`} columns={columns} rows={rows} rowKey={(s) => s.token} />
          ) : (
            <Empty action={<Button onClick={() => setFilter("ALL")}>Show all stocks</Button>}>
              {filter === "ALL" ? "No stock could be quoted at this size." : NOTHING[filter]}
            </Empty>
          )}
          {data.unquoted.length > 0 && (
            <p className="dim">Tracked, but with no pool the router can use at this size: {data.unquoted.map((s) => s.symbol).join(", ")}.</p>
          )}
          <AsOf from={spreads} />
        </div>
      ) : error ? (
        <Failed title="The spreads did not load" onRetry={retry}>
          {error.message}
        </Failed>
      ) : (
        <Loading what="spreads" rows={10} />
      )}
    </main>
  );
}
