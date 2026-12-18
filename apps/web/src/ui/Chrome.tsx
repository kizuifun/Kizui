"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useChainStatus } from "./data.ts";
import { count } from "./figures.ts";
import { Mark } from "./Mark.tsx";
import { NAV } from "./site.ts";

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
          <Mark />
          <span className="wordmark">KIZUI</span>
        </Link>
        <nav className="wide-nav" aria-label="Main">
          <Links path={path} />
        </nav>
        <Block />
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
