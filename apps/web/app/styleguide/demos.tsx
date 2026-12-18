"use client";

import { useState } from "react";
import { Button, DataRows, Failed, Loading, Panel } from "../../src/ui/components.tsx";
import { Lattice } from "../../src/ui/Lattice.tsx";
import { Num } from "../../src/ui/motion.tsx";
import { useApi } from "../../src/ui/useApi.ts";

export function LatticeDemo() {
  const [still, setStill] = useState(false);
  return (
    <>
      <Lattice still={still} />
      <p className="dim">
        {still
          ? "Still, as on every page with live prices: drawn once, no pulses, no answer to the pointer."
          : "Moving, as on pages without live prices: a pulse sets off every 1.2 seconds, and lines brighten near the pointer."}
      </p>
      <div className="line">
        <Button onClick={() => setStill(!still)}>{still ? "Let it move" : "Hold it still"}</Button>
      </div>
    </>
  );
}

export interface SampleFrame {
  readonly price: { readonly value: bigint; readonly text: string };
  readonly spread: { readonly value: bigint; readonly text: string };
}

export function NumberDemo({ frames }: { frames: readonly SampleFrame[] }) {
  const [i, setI] = useState(0);
  const { price, spread } = frames[i % frames.length]!;
  return (
    <>
      <Panel caption="Sample numbers, not prices">
        <DataRows
          rows={[
            ["Net price", <Num key="price" value={price.value} text={price.text} better="down" width={8} />],
            ["Net spread", <Num key="spread" value={spread.value} text={spread.text} better="down" width={10} />],
          ]}
        />
      </Panel>
      <div className="line">
        <Button onClick={() => setI(i + 1)}>Change the numbers</Button>
      </div>
    </>
  );
}

/** A real request, so that loading, failure and retry are the real ones. */
export function RequestDemo() {
  const { data, error, retry } = useApi<{ blockNumber: string; rpc: string }>("/api/chain-status");
  if (error !== null) {
    return (
      <Failed caption="Live request" title="Chain status did not load" onRetry={retry}>
        {error.message}
      </Failed>
    );
  }
  if (data === null) return <Loading caption="Live request" what="chain status" rows={2} />;
  return (
    <Panel caption="Live request">
      <DataRows
        rows={[
          ["Block", data.blockNumber],
          ["RPC", data.rpc],
        ]}
      />
    </Panel>
  );
}

export function FailedDemo() {
  const [tries, setTries] = useState(0);
  return (
    <Failed caption="Error" title="Spreads did not load" onRetry={() => setTries(tries + 1)}>
      {tries === 0
        ? "The chain RPC is not answering right now."
        : "The chain RPC is still not answering. This sample always fails; the live request beside it does not have to."}
    </Failed>
  );
}
