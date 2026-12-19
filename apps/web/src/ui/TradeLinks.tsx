import Link from "next/link";

/** Takes a stock to the desk, where the wallet is asked. Nothing is sent from here. */
export function TradeLinks({ symbol }: { symbol: string }) {
  const desk = (side: "buy" | "sell") => `/desk?${new URLSearchParams({ symbol, side })}`;
  return (
    <div className="line">
      <Link className="btn primary" href={desk("buy")}>
        Buy {symbol}
      </Link>
      <Link className="btn" href={desk("sell")}>
        Sell {symbol}
      </Link>
      <Link className="btn" href={`/history/${encodeURIComponent(symbol)}`}>
        See history
      </Link>
    </div>
  );
}
