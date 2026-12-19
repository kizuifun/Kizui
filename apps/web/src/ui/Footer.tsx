"use client";

import Link from "next/link";
import { useChainStatus } from "./data.ts";
import { count } from "./figures.ts";
import { Logo } from "./Mark.tsx";
import { NAV, REPO_URL } from "./site.ts";

/** The pages of the menu, split into the ones that show prices and the ones that explain them. */
const GROUPS = [
  ["Live data", NAV.slice(0, 4)],
  ["Learn", NAV.slice(4)],
] as const;

export function Footer() {
  const { data } = useChainStatus();
  return (
    <footer className="footer">
      <div className="footer-brand">
        <Link href="/" className="home" aria-label="Kizui, home">
          <Logo />
          <span className="wordmark">KIZUI</span>
        </Link>
        <p>What tokenized stocks on Robinhood Chain really cost against Wall Street, after every fee.</p>
      </div>
      {GROUPS.map(([title, links]) => (
        <nav key={title} aria-label={title}>
          <h2>{title}</h2>
          {links.map(([href, name]) => (
            <Link key={href} href={href}>
              {name}
            </Link>
          ))}
        </nav>
      ))}
      <div className="colophon">
        <p>{REPO_URL ? <a href={REPO_URL}>Source code</a> : "The source code is not public yet."}</p>
        <p>{data ? `As of block ${count(data.blockNumber)} on Robinhood Chain.` : "Robinhood Chain, chain 4663."}</p>
        <p className="icon-links">
          <a href="https://x.com/Kizui_fun" className="icon-link" aria-label="Kizui on X">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M18.3 2H21.6L14.4 10.3L22.9 22H16.2L11 15.1L5 22H1.7L9.4 13.1L1.2 2H8.1L12.8 8.3L18.3 2ZM17.2 20H19L7 3.9H5.1L17.2 20Z"
              />
            </svg>
          </a>
          {REPO_URL ? (
            <a href={REPO_URL} className="icon-link" aria-label="Kizui on GitHub">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
                <path
                  fill="currentColor"
                  d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.6 3 8.6 7.2 9.9.5.1.7-.2.7-.5v-1.9c-2.9.6-3.6-1.2-3.6-1.2-.5-1.2-1.2-1.6-1.2-1.6-1-.7.1-.6.1-.6 1.1.1 1.6 1.1 1.6 1.1 1 1.6 2.5 1.2 3.1.9.1-.7.4-1.2.6-1.5-2.3-.3-4.7-1.2-4.7-5.2 0-1.2.4-2.1 1.1-2.9-.1-.3-.5-1.4.1-2.9 0 0 .9-.3 3 1.1.9-.2 1.8-.4 2.7-.4.9 0 1.8.1 2.7.4 2.1-1.4 3-1.1 3-1.1.6 1.5.2 2.6.1 2.9.7.8 1.1 1.7 1.1 2.9 0 4-2.4 4.9-4.7 5.1.4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5 4.2-1.3 7.2-5.3 7.2-9.9 0-5.8-4.7-10.5-10.5-10.5Z"
                />
              </svg>
            </a>
          ) : null}
        </p>
      </div>
    </footer>
  );
}
