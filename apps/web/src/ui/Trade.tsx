"use client";

import { executeRoute, formatFixed, parseRouterCall, robinhoodChain, TradeError, type TradeStep } from "@kizui/sdk";
import { useState } from "react";
import { Button, DataRows } from "./components.tsx";
import type { RouteQuote } from "./data.ts";
import { exact } from "./figures.ts";
import { bestOf, readingOf } from "./Route.tsx";
import { explorerTx } from "./site.ts";
import { holdingText } from "./Wallet.tsx";
import { holdingsChanged, openWallet, useHolding, useWallet, type Address } from "./wallet.ts";

type Progress =
  | { readonly at: "idle" }
  | { readonly at: "busy"; readonly what: string; readonly step: TradeStep }
  | { readonly at: "done"; readonly what: string; readonly hash: string; readonly got: string }
  | { readonly at: "failed"; readonly what: string; readonly hash: string | null; readonly message: string; readonly pending: boolean };

/** A token amount, cut to six places: never more than there is. */
const units = (text: string | null) => formatFixed(exact(text), 18, { maxFraction: 6 });

const IDLE: Progress = { at: "idle" };

/** Units of a trade: what goes out and what comes in. */
const sides = (quote: RouteQuote) => {
  const buying = quote.side === "buy";
  return {
    verb: buying ? "Buy" : "Sell",
    tokenIn: (buying ? robinhoodChain.usdg : quote.token) as Address,
    unitIn: buying ? "USDG" : quote.symbol,
    unitOut: buying ? quote.symbol : "USDG",
  };
};

/** Sends routes one at a time. It lives on the desk, so a new quote or another stock does not lose a trade under way. */
export function useTrade() {
  const { connection } = useWallet();
  const [progress, setProgress] = useState<Progress>(IDLE);

  const send = async (quote: RouteQuote) => {
    const best = bestOf(quote);
    if (!connection || !best?.routerCall || progress.at === "busy") return;
    const { verb, unitIn, unitOut } = sides(quote);
    const what = `${verb} ${quote.symbol}, ${units(best.amountIn)} ${unitIn}`;
    setProgress({ at: "busy", what, step: { at: "checking" } });
    try {
      const call = parseRouterCall(best.routerCall);
      // Read before anything is sent, so that nothing can go wrong in telling what arrived.
      const decimals = decimalsOf(best.minAmountOut!, best.routerCall.args[3]!);
      const { hash, amountOutRaw } = await executeRoute({
        provider: connection.provider,
        account: connection.account,
        call,
        onStep: (step) => setProgress({ at: "busy", what, step }),
      });
      setProgress({ at: "done", what, hash, got: `${formatFixed(amountOutRaw, decimals, { maxFraction: 6 })} ${unitOut}` });
    } catch (err) {
      const known = err instanceof TradeError ? err : null;
      setProgress({ at: "failed", what, hash: known?.hash ?? null, message: known?.message ?? "Something went wrong before the wallet was asked.", pending: known?.code === "PENDING" });
    } finally {
      holdingsChanged();
    }
  };

  return { progress, send, clear: () => setProgress(IDLE) };
}

/** How many decimals a token has, from one amount written both ways: "0.64" and "640000" is 6. */
export function decimalsOf(text: string, raw: string): number {
  for (let decimals = 0; decimals <= 18; decimals++) {
    if (exact(text) === BigInt(raw) * 10n ** BigInt(18 - decimals)) return decimals;
  }
  throw new Error("The two amounts are not the same.");
}

const SAY: Record<TradeStep["at"], string> = {
  checking: "Checking your balance and the route.",
  approve: "Step 1 of 2. In your wallet, let KizuiRouter spend exactly this amount.",
  approving: "Step 1 of 2. Waiting for the approval to be in a block.",
  confirm: "Confirm the swap in your wallet.",
  swapping: "Waiting for the swap to be in a block.",
};

export function TradeProgress({ progress, onClear }: { progress: Progress; onClear: () => void }) {
  if (progress.at === "idle") return null;
  const hash = progress.at === "busy" ? ("hash" in progress.step ? progress.step.hash : null) : progress.hash;
  const className = progress.at === "done" ? "panel trade done" : progress.at === "failed" && !progress.pending ? "panel trade failed" : "panel trade";
  return (
    <div className={className} role="status">
      <span className="caption">{progress.what}</span>
      <p>{progress.at === "busy" ? SAY[progress.step.at] : progress.at === "done" ? `Done. ${progress.got} arrived in your wallet.` : progress.message}</p>
      <div className="line">
        {hash && (
          <a href={explorerTx(hash)} target="_blank" rel="noreferrer">
            See the transaction
          </a>
        )}
        {progress.at !== "busy" && <Button onClick={onClear}>Dismiss</Button>}
      </div>
    </div>
  );
}

/** The button that trades, with what it will cost and bring in beside it. */
export function Execute({ quote, busy, onSend }: { quote: RouteQuote; busy: boolean; onSend: (quote: RouteQuote) => void }) {
  const { connection } = useWallet();
  const best = bestOf(quote);
  const { verb, tokenIn, unitIn, unitOut } = sides(quote);
  const held = useHolding(tokenIn);
  const call = best?.routerCall ?? null;
  const ready = best !== null && call !== null;
  const needed = call && BigInt(call.args[2]!);
  const short = needed !== null && held.holding !== null && held.holding.raw < needed;
  return (
    <div className="panel">
      <span className="caption">
        {verb} {quote.symbol}
      </span>
      {ready && (
        <DataRows
          rows={[
            ["You pay", `${units(best.amountIn)} ${unitIn}`],
            ["You receive about", `${units(best.quotedOutput)} ${unitOut}`],
            ["You receive at least", `${units(best.minAmountOut)} ${unitOut}`],
            ...(connection?.onChain ? [["You hold", holdingText(held, unitIn, 6)] as const] : []),
          ]}
        />
      )}
      <div className="execute">
        {connection ? (
          <Button primary disabled={!ready || busy || short} onClick={() => onSend(quote)} aria-describedby="trade-note">
            {busy ? "In progress" : `${verb} ${quote.symbol}`}
          </Button>
        ) : (
          <Button primary onClick={() => openWallet(true)} aria-describedby="trade-note">
            Connect wallet to {verb.toLowerCase()}
          </Button>
        )}
        <p id="trade-note">
          {!ready
            ? "No pool that KizuiRouter can use fills this size."
            : short
              ? `This wallet does not hold enough ${unitIn} on Robinhood Chain for this size.`
              : readingOf(quote).sentence}
        </p>
      </div>
      <p className="note">Your wallet asks you up to twice: to allow exactly this amount, then to swap it. If less than the minimum would arrive, the swap is undone.</p>
    </div>
  );
}
