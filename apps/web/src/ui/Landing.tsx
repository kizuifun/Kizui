"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { SESSION, AsOf } from "./AsOf.tsx";
import { Board } from "./Board.tsx";
import { Closing } from "./Closing.tsx";
import { Failed, Loading } from "./components.tsx";
import { useChainStatus, useSpreads } from "./data.ts";
import { count, gasUsd, newYork, usd } from "./figures.ts";
import { Lattice } from "./Lattice.tsx";
import { Chevron, Logo } from "./Mark.tsx";
import { Reveal } from "./motion.tsx";
import { Ring } from "./Ring.tsx";
import { Splash } from "./Splash.tsx";
import { Steps } from "./Steps.tsx";
import { Tape } from "./Tape.tsx";

export function Landing() {
  const [ready, setReady] = useState(false);
  const onDone = useCallback(() => setReady(true), []);
  const spreads = useSpreads();
  const chain = useChainStatus();
  const { data, meta, error, retry } = spreads;
  return (
    <>
      <Splash onDone={onDone} />
      <Lattice still />
      <main className="landing">
        <div className={ready ? "opening" : "opening hold"}>
          <h1>
            <span className="rise">The gap,</span> <span className="shiny">after fees.</span>
          </h1>
          <p className="lead rise">
            What tokenized stocks on Robinhood Chain really cost against Wall Street, after the pool fee, price impact and gas.
          </p>
          <div className="line rise">
            <Link href="/dislocations" className="btn primary">
              See the spreads
              <Chevron />
            </Link>
            <Link href="/docs" className="btn">
              Read the docs
            </Link>
          </div>
          <p className="small rise">Robinhood Chain 4663</p>
        </div>

        <div className="strip">
          <span>
            <Logo />
            <strong>Kizui</strong>
            {chain.data && <span className="dim">Block {count(chain.data.blockNumber)}</span>}
          </span>
          {meta?.equityAt && meta.equitySession && (
            <span className="dim">
              Wall Street, {newYork(meta.equityAt)} New York, {SESSION[meta.equitySession]}
            </span>
          )}
        </div>

        <section className="board-section" aria-label="Every stock">
          <Reveal>
            <Board spreads={spreads} />
          </Reveal>
          <AsOf from={spreads} />
        </section>

        <section id="ring">
          <h2>Every stock, in your hand</h2>
          <p className="lead">Turn the ball and choose a stock to see its price, chart and routes.</p>
          {data ? (
            <Ring spreads={data} />
          ) : error ? (
            <Failed title="The stocks did not load" onRetry={retry}>
              {error.message}
            </Failed>
          ) : (
            <Loading what="every stock" rows={5} />
          )}
        </section>

        <section id="tape" aria-label="Every stock, one after another">
          {data ? (
            <>
              <dl className="tiles">
                <div>
                  <dt>Stocks tracked</dt>
                  <dd>{count(data.stocksTracked)}</dd>
                </div>
                <div>
                  <dt>Profitable</dt>
                  <dd>{data.profitableCount === 0 ? "None" : count(data.profitableCount)}</dd>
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
              <Tape spreads={data} />
              <p className="dim">Each spread is for buying {usd(data.usdSize)} of the stock.</p>
              <AsOf from={spreads} />
            </>
          ) : error ? (
            <Failed title="The spreads did not load" onRetry={retry}>
              {error.message}
            </Failed>
          ) : (
            <Loading what="spreads" rows={2} />
          )}
        </section>

        <section id="steps">
          <h2>How it works</h2>
          <Steps />
        </section>

        <Closing>
          <h2>
            <span>One stock.</span> <span className="shiny">Two prices.</span>
          </h2>
          <p className="lead">Pick a stock and a size, and compare every pool that trades it.</p>
          <div className="line">
            <Link href="/desk" className="btn primary">
              Open the desk
              <Chevron />
            </Link>
            <Link href="/about" className="btn">
              About Kizui
            </Link>
          </div>
        </Closing>
      </main>
    </>
  );
}
