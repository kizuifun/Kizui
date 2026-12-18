"use client";

import { Copy } from "./Copy.tsx";
import { useChainStatus } from "./data.ts";
import { count, shortAddress } from "./figures.ts";
import { CONTRACTS, explorerAddress, REPO_URL } from "./site.ts";

export function Footer() {
  const { data } = useChainStatus();
  return (
    <footer className="footer">
      <div>
        <h2>Contracts</h2>
        <ul className="contracts">
          {CONTRACTS.map(({ name, address }) => (
            <li key={name}>
              <span>{name}</span>
              {address ? (
                <>
                  <a href={explorerAddress(address)} title={address}>
                    {shortAddress(address)}
                  </a>
                  <Copy text={address} what={`the ${name} address`} />
                </>
              ) : (
                <span className="dim">not deployed yet</span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className="colophon">
        <p>{REPO_URL ? <a href={REPO_URL}>Source code</a> : "The source code is not public yet."}</p>
        <p>{data ? `As of block ${count(data.blockNumber)} on Robinhood Chain.` : "Robinhood Chain, chain 4663."}</p>
      </div>
    </footer>
  );
}
