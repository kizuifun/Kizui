"use client";

import { formatFixed, robinhoodChain } from "@kizui/sdk";
import dynamic from "next/dynamic";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Button, DataRows } from "./components.tsx";
import { Copy } from "./Copy.tsx";
import { shortAddress } from "./figures.ts";
import { TokenLogo } from "./Logo.tsx";
import { MailIcon } from "./Mark.tsx";
import { explorerAddress, GOOGLE_ICON, PRIVY_APP_ID } from "./site.ts";
import { askPrivy, connect, disconnect, openWallet, switchChain, useHolding, useWallet, PRIVY, type Connection, type HoldingState, type WalletState } from "./wallet.ts";

/** Wallets to offer where none was found. The icons are the makers' own, from their app store pages. `app` opens this page inside the wallet's own browser, for a phone. */
const KNOWN = [
  {
    id: "io.metamask",
    icon: "/wallets/metamask.png",
    name: "MetaMask",
    get: "https://metamask.io/download",
    app: (url: URL) => `https://metamask.app.link/dapp/${url.host}${url.pathname}${url.search}`,
  },
  {
    id: "com.coinbase.wallet",
    icon: "/wallets/coinbase.png",
    name: "Coinbase Wallet",
    get: "https://www.coinbase.com/wallet/downloads",
    app: (url: URL) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(url.href)}`,
  },
  {
    id: "com.trustwallet.app",
    icon: "/wallets/trust.png",
    name: "Trust Wallet",
    get: "https://trustwallet.com/download",
    app: (url: URL) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(url.href)}`,
  },
  {
    id: "com.okex.wallet",
    icon: "/wallets/okx.png",
    name: "OKX Wallet",
    get: "https://web3.okx.com/download",
    app: (url: URL) => `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url.href)}`)}`,
  },
  { id: "io.rabby", icon: "/wallets/rabby.png", name: "Rabby", get: "https://rabby.io/", app: null },
] as const;

/** Loaded when it is first needed. */
const Privy = dynamic(() => import("./Privy.tsx"), { ssr: false });

const TOUCH = "(hover: none) and (pointer: coarse)";
const onTouchChange = (changed: () => void) => {
  const query = matchMedia(TOUCH);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

export function holdingText({ holding, failed }: HoldingState, unit: string, places: number): string {
  if (holding) return formatFixed(holding.raw, holding.decimals, { maxFraction: places, suffix: ` ${unit}` });
  return failed ? "could not be read" : "reading";
}

function WalletIcon({ icon, name }: { icon: string | null; name: string }) {
  return (
    <span className="wallet-icon" aria-hidden="true">
      {/* From public/wallets, or a data URI the wallet handed over. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {icon ? <img src={icon} alt="" width={28} height={28} /> : name.charAt(0)}
    </span>
  );
}

function ChooseWallet({ found, asking, privy }: Pick<WalletState, "found" | "asking" | "privy">) {
  const touch = useSyncExternalStore(onTouchChange, () => matchMedia(TOUCH).matches, () => false);
  const others = KNOWN.filter((k) => !found.some((w) => w.id === k.id) && (!touch || k.app));
  return (
    <>
      {PRIVY_APP_ID !== null && (
        <div className="wallet-first">
          <Button primary disabled={asking !== null} onClick={() => askPrivy("google")}>
            <WalletIcon icon={GOOGLE_ICON} name="Google" />
            {asking === PRIVY && privy?.what !== "email" ? "Opening" : "Continue with Google"}
          </Button>
          <Button
            disabled={asking !== null}
            onClick={() => {
              // Privy draws its own window, which has to be on top.
              openWallet(false);
              askPrivy("email");
            }}
          >
            <MailIcon />
            Continue with email
          </Button>
          <p className="note">No wallet yet? Sign in with Google or your email and Privy makes one for you.</p>
        </div>
      )}
      {found.length > 0 ? (
        <ul className="wallets">
          {found.map((wallet) => (
            <li key={wallet.id}>
              <button type="button" onClick={() => void connect(wallet)} disabled={asking !== null}>
                <WalletIcon icon={wallet.icon} name={wallet.name} />
                <span>{wallet.name}</span>
                <span className="dim">{asking === wallet.id ? "Open your wallet" : "Connect"}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{touch ? "Open Kizui inside your wallet app to connect." : "No wallet was found in this browser. Install one, then reload this page."}</p>
      )}
      {(found.length === 0 || !touch) && others.length > 0 && (
        <div>
          <h3>{found.length > 0 ? "Other wallets" : touch ? "Open in" : "Install a wallet"}</h3>
          <ul className="wallets">
            {others.map((k) => (
              <li key={k.id}>
                <a href={touch && k.app ? k.app(new URL(location.href)) : k.get} {...(!touch && { target: "_blank", rel: "noreferrer" })}>
                  <WalletIcon icon={k.icon} name={k.name} />
                  <span>{k.name}</span>
                  <span className="dim">{touch ? "Open" : "Install"}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {PRIVY_APP_ID !== null && (
        <Button
          disabled={asking !== null}
          onClick={() => {
            // Privy draws its own window, which has to be on top.
            openWallet(false);
            askPrivy("more");
          }}
        >
          More wallets, or scan a QR code
        </Button>
      )}
      <p className="note">Each time you connect, your wallet asks you to sign a message. It costs nothing and moves nothing, and it lasts a day or until you disconnect. Kizui never asks for a recovery phrase.</p>
    </>
  );
}

const Held = ({ token, text }: { token: "ETH" | "USDG"; text: string }) => (
  <span className="with-logo">
    <TokenLogo token={token} />
    {text}
  </span>
);

function Connected({ connection }: { connection: Connection }) {
  const usdg = useHolding(robinhoodChain.usdg);
  const eth = useHolding(null);
  return (
    <>
      <div className="account">
        <WalletIcon icon={connection.icon} name={connection.name} />
        <span className="address">
          <a href={explorerAddress(connection.account)} title={connection.account}>
            {shortAddress(connection.account)}
          </a>
          <Copy text={connection.account} what="your address" />
        </span>
      </div>
      {connection.onChain ? (
        <>
          <DataRows
            rows={[
              ["USDG, to buy with", <Held key="usdg" token="USDG" text={holdingText(usdg, "USDG", 2)} />],
              ["ETH, for gas", <Held key="eth" token="ETH" text={holdingText(eth, "ETH", 6)} />],
            ]}
          />
          <p className="note">To add funds, send USDG and a little ETH to this address on Robinhood Chain, chain 4663. Sent on another network, they will not show here.</p>
        </>
      ) : (
        <div className="panel">
          <p>{connection.name} is on another chain. Kizui trades on Robinhood Chain.</p>
          <div className="line">
            <Button primary onClick={() => void switchChain()}>
              Switch to Robinhood Chain
            </Button>
          </div>
        </div>
      )}
      <div className="line">
        {connection.exportKey && (
          <Button
            onClick={() => {
              openWallet(false);
              void connection.exportKey!().catch(() => {});
            }}
          >
            Export the key
          </Button>
        )}
        <Button onClick={disconnect}>Disconnect</Button>
      </div>
    </>
  );
}

/** The header's button, and the window it opens. Rendered once, so the desk can open the same window. */
export function WalletButton() {
  const { found, connection, asking, error, open, privy } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <>
      <button type="button" className={connection ? "btn wallet-button" : "btn primary wallet-button"} onClick={() => openWallet(true)} aria-haspopup="dialog">
        {connection ? (
          <>
            <span className={connection.onChain ? "dot" : "dot off"} aria-hidden="true" />
            <span className="figures">{shortAddress(connection.account)}</span>
          </>
        ) : (
          <>
            Connect<span className="long"> wallet</span>
          </>
        )}
      </button>
      <dialog
        ref={dialog}
        className="lightbox wallet-box"
        aria-label={connection ? "Your wallet" : "Connect a wallet"}
        onClose={() => openWallet(false)}
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div className="plate">
          <div className="lightbox-head">
            <h2>{connection ? connection.name : "Connect a wallet"}</h2>
            <Button onClick={() => dialog.current?.close()}>Close</Button>
          </div>
          {error && (
            <p className="note wrong" role="alert">
              {error}
            </p>
          )}
          {/* Built when it is opened, so that nothing is read for a closed window. */}
          {open && (connection ? <Connected connection={connection} /> : <ChooseWallet found={found} asking={asking} privy={privy} />)}
        </div>
      </dialog>
      {PRIVY_APP_ID !== null && privy && <Privy appId={PRIVY_APP_ID} want={privy} />}
    </>
  );
}
