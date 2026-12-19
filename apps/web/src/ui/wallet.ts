import { isRejection, onRobinhoodChain, readHolding, robinhoodChain, signIn, switchToRobinhoodChain, TradeError, type Holding, type WalletProvider } from "@kizui/sdk";
import { useEffect, useState, useSyncExternalStore } from "react";
import { PRIVY_APP_ID } from "./site.ts";

/*
 * The one wallet connection, shared by the header and the desk. Wallets find
 * the page through EIP-6963; nothing here holds or asks for a key.
 */

export type Address = `0x${string}`;

export interface FoundWallet {
  /** The wallet's reverse domain name, the same on every visit. */
  readonly id: string;
  readonly name: string;
  readonly icon: string | null;
  readonly provider: WalletProvider;
  /** Shows the owner the key of a wallet that was made for them. The page never sees it. */
  readonly exportKey?: () => Promise<void>;
  /** Signs out of whatever holds the wallet, so that the next connection asks again. */
  readonly leave?: () => Promise<void>;
}

/** What Privy was loaded for: a sign-in, the way back from one, the wallet of the last visit, or the longer list of wallets. */
export interface PrivyWant {
  readonly what: "google" | "email" | "return" | "restore" | "more";
  /** Goes up with every request. */
  readonly n: number;
}

export interface Connection extends FoundWallet {
  readonly account: Address;
  readonly onChain: boolean;
}

export interface WalletState {
  readonly found: readonly FoundWallet[];
  readonly connection: Connection | null;
  /** The wallet that is being asked right now. */
  readonly asking: string | null;
  readonly error: string | null;
  readonly open: boolean;
  /** Goes up when a trade has changed what the account holds. */
  readonly version: number;
  /** Null until something needs Privy. */
  readonly privy: PrivyWant | null;
}

const REMEMBERED = "kizui:wallet";
/** A signature keeps the wallet connected across pages and reloads for this long. */
const SIGNED_FOR_MS = 24 * 60 * 60_000;
/** Wallets answer at once. One that has not by now only offers window.ethereum. */
const LEGACY_AFTER_MS = 600;

const START: WalletState = { found: [], connection: null, asking: null, error: null, open: false, version: 0, privy: null };
let state = START;
const listeners = new Set<() => void>();
let started = false;
let unwatch = () => {};

function set(change: Partial<WalletState>): void {
  state = { ...state, ...change };
  for (const changed of listeners) changed();
}

/** What the owner last signed for and has not disconnected since. */
export interface Signed {
  readonly id: string;
  readonly account: Address;
  /** Milliseconds. */
  readonly until: number;
}

/** Reads what was stored. null for anything else, and once it has run out. */
export function readSigned(text: string | null, now: number): Signed | null {
  try {
    const { id, account, until } = JSON.parse(text ?? "null") as Record<string, unknown>;
    if (typeof id !== "string" || typeof until !== "number" || until <= now || until > now + SIGNED_FOR_MS) return null;
    const owner = firstAccount([account]);
    return owner && { id, account: owner, until };
  } catch {
    return null;
  }
}

function remembered(): Signed | null {
  try {
    return readSigned(localStorage.getItem(REMEMBERED), Date.now());
  } catch {
    return null;
  }
}

const sameAccount = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();

function remember(signed: Signed | null): void {
  try {
    if (signed === null) localStorage.removeItem(REMEMBERED);
    else localStorage.setItem(REMEMBERED, JSON.stringify(signed));
  } catch {
    // Storage is blocked. The wallet has to be chosen again on the next visit.
  }
}

const firstAccount = (accounts: unknown): Address | null => {
  const first: unknown = Array.isArray(accounts) ? accounts[0] : null;
  return typeof first === "string" && /^0x[0-9a-fA-F]{40}$/.test(first) ? (first as Address) : null;
};

function add(wallet: FoundWallet): void {
  if (state.found.some((w) => w.id === wallet.id)) return;
  set({ found: [...state.found, wallet].sort((a, b) => a.name.localeCompare(b.name)) });
  // Come back to the wallet that was signed for, if it still shares that account. This asks its owner nothing.
  const signed = remembered();
  if (!state.connection && signed?.id === wallet.id) {
    wallet.provider
      .request({ method: "eth_accounts" })
      .then(async (accounts) => {
        const account = firstAccount(accounts);
        if (account && sameAccount(account, signed.account) && !state.connection) await attach(wallet, account);
      })
      .catch(() => {});
  }
}

function start(): void {
  if (started) return;
  started = true;
  addEventListener("eip6963:announceProvider", (event) => {
    const detail = (event as CustomEvent<{ info?: { rdns?: unknown; name?: unknown; icon?: unknown }; provider?: WalletProvider }>).detail;
    const { rdns, name, icon } = detail?.info ?? {};
    if (typeof rdns !== "string" || typeof name !== "string" || typeof detail.provider?.request !== "function") return;
    add({ id: rdns, name, icon: typeof icon === "string" && icon.startsWith("data:image/") ? icon : null, provider: detail.provider });
  });
  dispatchEvent(new Event("eip6963:requestProvider"));
  if (PRIVY_APP_ID !== null) {
    if (new URLSearchParams(location.search).has("privy_oauth_code")) askPrivy("return");
    else if (remembered()?.id === PRIVY) askPrivy("restore");
  }
  setTimeout(() => {
    const legacy = (globalThis as { ethereum?: WalletProvider }).ethereum;
    if (state.found.length === 0 && typeof legacy?.request === "function") add({ id: "browser", name: "Browser wallet", icon: null, provider: legacy });
  }, LEGACY_AFTER_MS);
}

/** Asks for the signature that every new connection needs, and remembers it. */
async function sign({ id, provider }: FoundWallet, account: Address): Promise<void> {
  const until = Date.now() + SIGNED_FOR_MS;
  await signIn({
    provider,
    account,
    origin: location.origin,
    statement: "Connect this wallet to Kizui. This costs nothing and moves nothing.",
    expiresAt: new Date(until),
  });
  remember({ id, account, until });
}

async function attach(wallet: FoundWallet, account: Address): Promise<void> {
  const onChain = await onRobinhoodChain(wallet.provider).catch(() => false);
  unwatch();
  const { provider } = wallet;
  const onAccounts = (accounts: unknown) => {
    const next = firstAccount(accounts);
    if (next && sameAccount(next, account)) return;
    forget();
    // The signature was for the other account.
    if (next) set({ error: `${wallet.name} changed to another account. Connect again to sign for it.`, open: true });
  };
  const onChainChanged = (chain: unknown) => {
    if (state.connection) set({ connection: { ...state.connection, onChain: Number(chain) === robinhoodChain.chainId } });
  };
  provider.on?.("accountsChanged", onAccounts);
  provider.on?.("chainChanged", onChainChanged);
  unwatch = () => {
    provider.removeListener?.("accountsChanged", onAccounts);
    provider.removeListener?.("chainChanged", onChainChanged);
  };
  set({ connection: { ...wallet, account, onChain }, error: null });
}

/** The wallet Privy made, whether its owner signed in with Google or by email. */
export const PRIVY = "privy";

/** Loads Privy if it has to, and asks it for something. */
export function askPrivy(what: PrivyWant["what"]): void {
  set({ privy: { what, n: (state.privy?.n ?? 0) + 1 }, asking: what === "restore" ? null : PRIVY, error: null });
}

/** Privy is done and there is no wallet. `forget` when the sign-in of the last visit has run out. */
export function privySettled(forget = false): void {
  if (forget) remember(null);
  set({ asking: null });
}

export const privyFailed = (error: string) => set({ asking: null, error, open: true });

/** Takes a wallet that Privy connected. */
export async function adopt(wallet: FoundWallet, address: string): Promise<void> {
  const account = firstAccount([address]);
  if (!account) throw new Error("The wallet gave no address.");
  const asked = state.privy?.what !== "restore";
  if (asked) {
    // Privy draws its own window for the signature, which has to be on top.
    set({ open: false });
    try {
      await sign(wallet, account);
    } catch (err) {
      await wallet.leave?.().catch(() => {});
      throw err;
    }
  } else {
    const signed = remembered();
    if (signed?.id !== wallet.id || !sameAccount(signed.account, account)) return privySettled(true);
  }
  await attach(wallet, account);
  if (asked) await switchChain();
  // A new wallet is empty, so show its owner the address to fund.
  set({ asking: null, ...(asked && { open: true }) });
}

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : "The wallet did not answer.");

export async function connect(wallet: FoundWallet): Promise<void> {
  if (state.asking) return;
  set({ asking: wallet.id, error: null });
  try {
    const account = firstAccount(await wallet.provider.request({ method: "eth_requestAccounts" }));
    if (!account) throw new Error(`${wallet.name} shared no account. Unlock it and try again.`);
    await sign(wallet, account);
    await attach(wallet, account);
    await switchChain();
    if (!state.error) set({ open: false });
  } catch (err) {
    const waiting = (err as { code?: unknown } | null)?.code === -32002;
    set({
      error:
        err instanceof TradeError
          ? err.message
          : isRejection(err)
            ? `You declined the connection in ${wallet.name}.`
            : waiting
              ? `${wallet.name} is already asking. Open it to answer.`
              : messageOf(err),
    });
  } finally {
    set({ asking: null });
  }
}

/** Moves the connected wallet to Robinhood Chain, adding the chain if it has to. */
export async function switchChain(): Promise<void> {
  const { connection } = state;
  if (!connection) return;
  set({ error: null });
  try {
    await switchToRobinhoodChain(connection.provider);
    if (state.connection) set({ connection: { ...state.connection, onChain: true } });
  } catch (err) {
    set({ error: err instanceof TradeError ? err.message : messageOf(err) });
  }
}

/** Forgets the wallet and the signature here. */
function forget(): void {
  unwatch();
  unwatch = () => {};
  remember(null);
  set({ connection: null, error: null });
}

/** Forgets the wallet, and has the wallet forget this page, so that the next connection asks for everything again. */
export function disconnect(): void {
  const { connection } = state;
  forget();
  if (!connection) return;
  const left = connection.leave
    ? connection.leave()
    : // Not every wallet knows this request. The signature is asked for again either way.
      connection.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] });
  left.catch(() => {});
}

export const openWallet = (open: boolean) => set({ open, error: null });
export const holdingsChanged = () => set({ version: state.version + 1 });

function subscribe(changed: () => void): () => void {
  listeners.add(changed);
  start();
  return () => listeners.delete(changed);
}

export const useWallet = (): WalletState => useSyncExternalStore(subscribe, () => state, () => START);

export interface HoldingState {
  readonly holding: Holding | null;
  readonly failed: boolean;
}
const UNREAD: HoldingState = { holding: null, failed: false };

/** What the connected account holds of `token`; of ETH for null. Read nothing for undefined. */
export function useHolding(token: Address | null | undefined): HoldingState {
  const { connection, version } = useWallet();
  const provider = connection?.onChain ? connection.provider : null;
  const account = connection?.account;
  const key = provider && account && token !== undefined ? `${connection.id}:${account}:${token}:${version}` : null;
  const [read, setRead] = useState<{ key: string | null } & HoldingState>({ key: null, ...UNREAD });
  useEffect(() => {
    if (key === null || !provider || !account || token === undefined) return;
    let stale = false;
    readHolding(provider, account, token).then(
      (holding) => stale || setRead({ key, holding, failed: false }),
      () => stale || setRead({ key, holding: null, failed: true }),
    );
    return () => {
      stale = true;
    };
  }, [key, provider, account, token]);
  return read.key === key ? read : UNREAD;
}
