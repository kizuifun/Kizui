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
        <p>
          <a href="https://x.com/Kizui_fun" className="x-link" aria-label="Kizui on X">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M18.3 2H21.6L14.4 10.3L22.9 22H16.2L11 15.1L5 22H1.7L9.4 13.1L1.2 2H8.1L12.8 8.3L18.3 2ZM17.2 20H19L7 3.9H5.1L17.2 20Z"
              />
            </svg>
          </a>
        </p>
      </div>
    </footer>
  );
}
