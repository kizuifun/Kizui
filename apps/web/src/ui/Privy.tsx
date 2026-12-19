"use client";

import { robinhoodChain, robinhoodViemChain } from "@kizui/sdk";
import {
  getEmbeddedConnectedWallet,
  PrivyProvider,
  useConnectWallet,
  useCreateWallet,
  useExportWallet,
  useLogin,
  useLoginWithOAuth,
  usePrivy,
  useWallets,
  type ConnectedWallet,
  type PrivyClientConfig,
} from "@privy-io/react-auth";
import { useEffect, useRef, useState } from "react";
import { GOOGLE_ICON } from "./site.ts";
import { adopt, PRIVY, privyFailed, privySettled, type PrivyWant } from "./wallet.ts";

/*
 * Sign-in with Google or by email, and the wallets that need a QR code. All of it
 * comes from Privy, and this file is the only one that imports it. It is large, so it is
 * loaded when somebody asks for it and never on the server.
 */

const RETURN_TIMEOUT_MS = 30_000;

/** Reads the page's own green, because colours live in tokens.css only. */
const accent = () => getComputedStyle(document.documentElement).getPropertyValue("--forest").trim() as `#${string}`;

const configOf = (): PrivyClientConfig => ({
  loginMethods: ["google", "email"],
  defaultChain: robinhoodViemChain,
  supportedChains: [robinhoodViemChain],
  // The wallet is made below, once, and the owner is asked before every transaction.
  embeddedWallets: { ethereum: { createOnLogin: "off" }, showWalletUIs: true },
  appearance: { theme: "light", accentColor: accent(), walletChainType: "ethereum-only" },
});

export default function Privy({ appId, want }: { appId: string; want: PrivyWant }) {
  const [config] = useState(configOf);
  return (
    <PrivyProvider appId={appId} config={config}>
      <Bridge want={want} />
    </PrivyProvider>
  );
}

const messageOf = (err: unknown, otherwise: string) => (err instanceof Error && err.message ? err.message : otherwise);

/** Hands Privy's wallets to the page's own connection. Draws nothing. */
function Bridge({ want }: { want: PrivyWant }) {
  const { ready, authenticated, user, logout, error } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const { exportWallet } = useExportWallet();
  const { initOAuth } = useLoginWithOAuth({ onError: (code) => privyFailed(`Google sign-in did not finish (${code}).`) });
  const { login } = useLogin({
    onError: (code) => (code === "exited_auth_flow" ? privySettled() : privyFailed(`Email sign-in did not finish (${code}).`)),
  });
  const { connectWallet } = useConnectWallet({
    onSuccess: ({ wallet }) => void take(wallet as ConnectedWallet),
    onError: () => privySettled(),
  });
  const answered = useRef(0);
  const prompted = useRef(0);
  const leaving = useRef(false);
  const creating = useRef(false);

  const take = async (wallet: ConnectedWallet, own = false) => {
    try {
      if (own) await wallet.switchChain(robinhoodChain.chainId);
      const provider = await wallet.getEthereumProvider();
      // Typed as text, but Privy's own wallet carries a component here.
      const icon: unknown = wallet.meta.icon;
      const google = own && user?.google !== undefined;
      await adopt(
        {
          id: own ? PRIVY : `privy:${wallet.walletClientType}`,
          name: google ? "Google wallet" : own ? "Email wallet" : wallet.meta.name,
          icon: google ? GOOGLE_ICON : typeof icon === "string" && icon.startsWith("data:image/") ? icon : null,
          provider,
          ...(own ? { exportKey: () => exportWallet({ address: wallet.address }), leave: logout } : { leave: async () => wallet.disconnect() }),
        },
        wallet.address,
      );
    } catch (err) {
      privyFailed(messageOf(err, "The wallet could not be opened."));
    }
  };

  useEffect(() => {
    if (error) privyFailed(messageOf(error, "Sign-in could not be loaded."));
  }, [error]);

  // If Google sent somebody back without an answer, say so instead of waiting for ever.
  const waiting = want.what === "return" && !authenticated;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      // Signed out again since: the sign-in itself did finish.
      if (answered.current !== want.n) privyFailed("Google sign-in did not finish. Try again.");
    }, RETURN_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waiting, want.n]);

  // What was asked for, answered once each time it is asked.
  useEffect(() => {
    if (!ready || answered.current === want.n) return;
    if (want.what === "more") {
      answered.current = want.n;
      connectWallet({ walletList: ["wallet_connect_qr", "robinhood_wallet", "rainbow", "uniswap", "binance", "bitget_wallet", "bybit_wallet", "safe", "wallet_connect"], walletChainType: "ethereum-only" });
      return;
    }
    // Somebody who chooses Google or email means to sign in now, not to get the last account back.
    if (authenticated && (want.what === "google" || want.what === "email") && prompted.current !== want.n) {
      if (leaving.current) return;
      leaving.current = true;
      logout()
        .catch((err: unknown) => {
          answered.current = want.n;
          privyFailed(messageOf(err, "The last sign-in could not be ended."));
        })
        .finally(() => {
          leaving.current = false;
        });
      return;
    }
    if (!authenticated) {
      // On the way back from Google, Privy is still reading the answer in the address.
      if (want.what === "return") return;
      // Stays unanswered until the code from the email is in, then goes on below.
      if (want.what === "email") {
        if (prompted.current !== want.n) {
          prompted.current = want.n;
          login({ loginMethods: ["email"] });
        }
        return;
      }
      answered.current = want.n;
      if (want.what === "google") initOAuth({ provider: "google" }).catch((err: unknown) => privyFailed(messageOf(err, "Google sign-in did not start.")));
      else privySettled(true);
      return;
    }
    if (!walletsReady) return;
    const own = getEmbeddedConnectedWallet(wallets);
    if (own) {
      answered.current = want.n;
      void take(own, true);
      return;
    }
    // Signed in for the first time. A wallet that exists but is not listed yet arrives on its own.
    const exists = user?.linkedAccounts.some((a) => a.type === "wallet" && a.walletClientType?.startsWith("privy"));
    if (exists || creating.current) return;
    creating.current = true;
    createWallet()
      .catch((err: unknown) => privyFailed(messageOf(err, "Your wallet could not be made.")))
      .finally(() => {
        creating.current = false;
      });
  });

  return null;
}
