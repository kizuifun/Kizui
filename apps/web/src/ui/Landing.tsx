"use client";

import { useCallback, useState } from "react";
import { AsOf } from "./AsOf.tsx";
import { Failed, Loading } from "./components.tsx";
import { useSpreads } from "./data.ts";
import { count, gasUsd, usd } from "./figures.ts";
import { Lattice } from "./Lattice.tsx";
import { Rail } from "./Rail.tsx";
import { Ring } from "./Ring.tsx";
import { Splash } from "./Splash.tsx";
import { Steps } from "./Steps.tsx";
import { Tape } from "./Tape.tsx";

export function Landing() {
  const [ready, setReady] = useState(false);
  const onDone = useCallback(() => setReady(true), []);
  const spreads = useSpreads();
  const { data, error, retry } = spreads;
  const failed = error && !data && (
    <Failed title="The spreads did not load" onRetry={retry}>
      {error.message}
    </Failed>
  );
  return (
    <>
      <Splash onDone={onDone} />
      <Lattice still />
      <Rail />
      <main className="landing">
        <section id="ring" aria-label="The gap, after fees">
          <Ring spreads={data} ready={ready} />
          <div className="ring-note">
            {failed || (
              <>
                <p>{data ? "Drag to turn it. Choose a stock to see its routes." : "Reading every pool."}</p>
                <AsOf from={spreads} />
              </>
            )}
          </div>
        </section>

        <section id="tape">
          <h2>Every stock, right now</h2>
          {data ? (
            <>
              <Tape stocks={data.stocks} />
              <dl className="tiles">
                <div>
                  <dt>Stocks tracked</dt>
                  <dd>{count(data.stocksTracked)}</dd>
                </div>
                <div>
                  <dt>Profitable</dt>
                  <dd>{data.profitableCount === 0 ? "None right now" : count(data.profitableCount)}</dd>
                </div>
                <div className="secondary">
                  <dt>Pools scanned</dt>
                  <dd>{count(data.poolsScanned)}</dd>
                </div>
                <div className="secondary">
                  <dt>Gas for one swap, median</dt>
                  <dd>{gasUsd(data.medianSwapGasUsd) ?? "Unavailable"}</dd>
                </div>
              </dl>
              <p className="dim">Each spread is for buying {usd(data.usdSize)} of the stock.</p>
              <AsOf from={spreads} />
            </>
          ) : (
            failed || <Loading what="spreads" rows={2} />
          )}
        </section>

        <section id="steps">
          <h2>How it works</h2>
          <Steps />
        </section>
      </main>
    </>
  );
}
