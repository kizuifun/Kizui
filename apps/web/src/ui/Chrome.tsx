"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useChainStatus } from "./data.ts";
import { count } from "./figures.ts";
import { Logo, XIcon } from "./Mark.tsx";
import { NAV, REPO_URL, X_URL } from "./site.ts";
import { WalletButton } from "./Wallet.tsx";

const DISMISSED = "kizui:bar-dismissed";
const SLIDES_PAST = 40;

const listeners = new Set<() => void>();
let dismissedHere = false;

function isDismissed(): boolean {
  if (dismissedHere) return true;
  try {
    return sessionStorage.getItem(DISMISSED) === "1";
  } catch {
    return false;
  }
}

function dismiss(): void {
  dismissedHere = true;
  try {
    sessionStorage.setItem(DISMISSED, "1");
  } catch {
    // Storage is blocked. The bar stays away until the next page load.
  }
  for (const changed of listeners) changed();
}

const onDismiss = (changed: () => void) => {
  listeners.add(changed);
  return () => listeners.delete(changed);
};

const onScroll = (changed: () => void) => {
  addEventListener("scroll", changed, { passive: true });
  return () => removeEventListener("scroll", changed);
};

/** The newest block, so that no page shows a figure without one. */
function Block() {
  const { data, error } = useChainStatus();
  const live = data !== null && error === null;
  return (
    <span className={live ? "block live" : error ? "block down" : "block"} title={error?.message}>
      <span className="sr-only">Block </span>
      {data ? count(data.blockNumber) : error ? "No block" : "…"}
    </span>
  );
}

function Links({ path }: { path: string }) {
  return NAV.map(([href, name]) => (
    <Link key={href} href={href} aria-current={path === href || path.startsWith(`${href}/`) ? "page" : undefined}>
      {name}
    </Link>
  ));
}

export function Header() {
  const path = usePathname();
  const dismissed = useSyncExternalStore(onDismiss, isDismissed, () => false);
  const scrolled = useSyncExternalStore(onScroll, () => scrollY > SLIDES_PAST, () => false);
  const [open, setOpen] = useState(false);
  const [shownAt, setShownAt] = useState(path);
  if (shownAt !== path) {
    setShownAt(path);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className={dismissed || scrolled ? "chrome up" : "chrome"}>
      <div className="bar" inert={dismissed || scrolled}>
        <p>Every figure on this site is net of pool fee, price impact and gas.</p>
        <button type="button" className="copy" onClick={dismiss}>
          Dismiss
        </button>
      </div>
      <header className="header">
        <Link href="/" className="home" aria-label="Kizui, home">
          <Logo />
          <span className="wordmark">KIZUI</span>
        </Link>
        <nav className="wide-nav" aria-label="Main">
          <Links path={path} />
        </nav>
        <Block />
        <a href={X_URL} className="icon-link" aria-label="Kizui on X">
          <XIcon size={18} />
        </a>
        {REPO_URL ? (
          <a href={REPO_URL} className="icon-link" aria-label="Kizui on GitHub">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.6 3 8.6 7.2 9.9.5.1.7-.2.7-.5v-1.9c-2.9.6-3.6-1.2-3.6-1.2-.5-1.2-1.2-1.6-1.2-1.6-1-.7.1-.6.1-.6 1.1.1 1.6 1.1 1.6 1.1 1 1.6 2.5 1.2 3.1.9.1-.7.4-1.2.6-1.5-2.3-.3-4.7-1.2-4.7-5.2 0-1.2.4-2.1 1.1-2.9-.1-.3-.5-1.4.1-2.9 0 0 .9-.3 3 1.1.9-.2 1.8-.4 2.7-.4.9 0 1.8.1 2.7.4 2.1-1.4 3-1.1 3-1.1.6 1.5.2 2.6.1 2.9.7.8 1.1 1.7 1.1 2.9 0 4-2.4 4.9-4.7 5.1.4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5 4.2-1.3 7.2-5.3 7.2-9.9 0-5.8-4.7-10.5-10.5-10.5Z"
              />
            </svg>
          </a>
        ) : null}
        <WalletButton />
        {/* Opens without a script too. */}
        <details className="menu" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>Menu</summary>
          <nav aria-label="Main">
            <Links path={path} />
          </nav>
        </details>
      </header>
    </div>
  );
}
