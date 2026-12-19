import { robinhoodChain } from "@kizui/sdk/chain.js";
import { PRIVY_APP_ID } from "./site.js";

/**
 * @import { Address } from "viem"
 * @import { Holding, WalletProvider } from "@kizui/sdk/trade.js"
 */

/*
 * The one wallet connection, shared by the header and the desk. Wallets find
 * the page through EIP-6963; nothing here holds or asks for a key. The code
 * that signs, trades and talks to Privy is large, so it is loaded when it is
 * first needed.
 */

const loadSdk = () => import("@kizui/sdk/trade.js");
const loadPrivy = () => import("./privy.js");

/**
 * @typedef {object} FoundWallet
 * @property {string} id The wallet's reverse domain name, the same on every visit.
 * @property {string} name
 * @property {string | null} icon
 * @property {WalletProvider} provider
 * @property {() => Promise<void>} [exportKey] Shows the owner the key of a wallet that was made for them. The page never sees it.
 * @property {() => Promise<void>} [leave] Signs out of whatever holds the wallet, so that the next connection asks again.
 */

/** @typedef {FoundWallet & { account:Address, onChain:boolean }} Connection */

/**
 * @typedef {object} WalletState
 * @property {FoundWallet[]} found
 * @property {Connection | null} connection
 * @property {string | null} asking The wallet that is being asked right now.
 * @property {string | null} error
 * @property {boolean} open
 * @property {number} version Goes up when what the account holds has to be read again.
 * @property {{ sentTo:string | null } | null} email Signing in by email: where the code went, once one is on its way.
 */

const REMEMBERED = "kizui:wallet";
/** A signature keeps the wallet connected across pages and reloads for this long. */
const SIGNED_FOR_MS = 24 * 60 * 60_000;
/** Wallets answer at once. One that has not by now only offers window.ethereum. */
const LEGACY_AFTER_MS = 600;
const RETURN_TIMEOUT_MS = 30_000;

/** The wallet Privy made, whether its owner signed in with Google or by email. */
export const PRIVY = "privy";

/** @type {WalletState} */
let state = { found: [], connection: null, asking: null, error: null, open: false, version: 0, email: null };
const listeners = new Set();
let started = false;
let unwatch = () => {};

/** @param {Partial<WalletState>} change */
function set(change) {
  state = { ...state, ...change };
  for (const changed of [...listeners]) changed(state);
}

/**
 * Calls `changed` with the state now and after every change.
 * @param {(state:WalletState) => void} changed
 */
export function followWallet(changed) {
  listeners.add(changed);
  start();
  changed(state);
}

export const wallet = () => state;

/**
 * What the owner last signed for and has not disconnected since.
 * @typedef {object} Signed
 * @property {string} id
 * @property {Address} account
 * @property {number} until Milliseconds.
 */

/**
 * Reads what was stored. null for anything else, and once it has run out.
 * @param {string | null} text
 * @param {number} now
 * @returns {Signed | null}
 */
export function readSigned(text, now) {
  try {
    const { id, account, until } = JSON.parse(text ?? "null");
    if (typeof id !== "string" || typeof until !== "number" || until <= now || until > now + SIGNED_FOR_MS) return null;
    const owner = firstAccount([account]);
    return owner && { id, account: owner, until };
  } catch {
    return null;
  }
}

/** @returns {Signed | null} */
function remembered() {
  try {
    return readSigned(localStorage.getItem(REMEMBERED), Date.now());
  } catch {
    return null;
  }
}

/** @param {Signed | null} signed */
function remember(signed) {
  try {
    if (signed === null) localStorage.removeItem(REMEMBERED);
    else localStorage.setItem(REMEMBERED, JSON.stringify(signed));
  } catch {
    // Storage is blocked. The wallet has to be chosen again on the next visit.
  }
}

const sameAccount = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * @param {unknown} accounts
 * @returns {Address | null}
 */
const firstAccount = (accounts) => {
  const first = Array.isArray(accounts) ? accounts[0] : null;
  return typeof first === "string" && /^0x[0-9a-fA-F]{40}$/.test(first) ? first : null;
};

/** @param {FoundWallet} found */
function add(found) {
  if (state.found.some((w) => w.id === found.id)) return;
  set({ found: [...state.found, found].sort((a, b) => a.name.localeCompare(b.name)) });
  // Come back to the wallet that was signed for, if it still shares that account. This asks its owner nothing.
  const signed = remembered();
  if (!state.connection && signed?.id === found.id) {
    found.provider
      .request({ method: "eth_accounts" })
      .then(async (accounts) => {
        const account = firstAccount(accounts);
        if (account && sameAccount(account, signed.account) && !state.connection) await attach(found, account);
      })
      .catch(() => {});
  }
}

function start() {
  if (started) return;
  started = true;
  addEventListener("eip6963:announceProvider", ({ detail }) => {
    const { rdns, name, icon } = detail?.info ?? {};
    if (typeof rdns !== "string" || typeof name !== "string" || typeof detail.provider?.request !== "function") return;
    add({ id: rdns, name, icon: typeof icon === "string" && icon.startsWith("data:image/") ? icon : null, provider: detail.provider });
  });
  dispatchEvent(new Event("eip6963:requestProvider"));
  if (PRIVY_APP_ID !== null) {
    if (new URLSearchParams(location.search).has("privy_oauth_code")) void comeBack();
    else if (remembered()?.id === PRIVY) void restore();
    // Back from Google with the browser's own button: the page is as it was left.
    addEventListener("pageshow", (e) => {
      if (e.persisted && state.asking === PRIVY) set({ asking: null });
    });
  }
  setTimeout(() => {
    const legacy = globalThis.ethereum;
    if (state.found.length === 0 && typeof legacy?.request === "function") add({ id: "browser", name: "Browser wallet", icon: null, provider: legacy });
  }, LEGACY_AFTER_MS);
}

/**
 * Asks for the signature that every new connection needs, and remembers it.
 * @param {FoundWallet} wallet
 * @param {Address} account
 */
async function sign({ id, provider }, account) {
  const { signIn } = await loadSdk();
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

/**
 * @param {FoundWallet} found
 * @param {Address} account
 */
async function attach(found, account) {
  const { provider } = found;
  const isOurs = (chain) => Number(chain) === robinhoodChain.chainId;
  const onChain = await provider.request({ method: "eth_chainId" }).then(isOurs, () => false);
  unwatch();
  const onAccounts = (accounts) => {
    const next = firstAccount(accounts);
    if (next && sameAccount(next, account)) return;
    forget();
    // The signature was for the other account.
    if (next) set({ error: `${found.name} changed to another account. Connect again to sign for it.`, open: true });
  };
  const onChainChanged = (chain) => {
    if (state.connection) set({ connection: { ...state.connection, onChain: isOurs(chain) } });
  };
  provider.on?.("accountsChanged", onAccounts);
  provider.on?.("chainChanged", onChainChanged);
  unwatch = () => {
    provider.removeListener?.("accountsChanged", onAccounts);
    provider.removeListener?.("chainChanged", onChainChanged);
  };
  set({ connection: { ...found, account, onChain }, error: null });
}

const messageOf = (err, otherwise = "The wallet did not answer.") => (err instanceof Error && err.message ? err.message : otherwise);

/** @param {FoundWallet} found */
export async function connect(found) {
  if (state.asking) return;
  set({ asking: found.id, error: null });
  try {
    const account = firstAccount(await found.provider.request({ method: "eth_requestAccounts" }));
    if (!account) throw new Error(`${found.name} shared no account. Unlock it and try again.`);
    await sign(found, account);
    await attach(found, account);
    await switchChain();
    if (!state.error) set({ open: false });
  } catch (err) {
    const { isRejection, TradeError } = await loadSdk().catch(() => ({}));
    set({
      error:
        TradeError && err instanceof TradeError
          ? err.message
          : isRejection?.(err)
            ? `You declined the connection in ${found.name}.`
            : err?.code === -32002
              ? `${found.name} is already asking. Open it to answer.`
              : messageOf(err),
    });
  } finally {
    set({ asking: null });
  }
}

/** Moves the connected wallet to Robinhood Chain, adding the chain if it has to. */
export async function switchChain() {
  const { connection } = state;
  if (!connection) return;
  set({ error: null });
  try {
    const { switchToRobinhoodChain } = await loadSdk();
    await switchToRobinhoodChain(connection.provider);
    if (state.connection) set({ connection: { ...state.connection, onChain: true } });
  } catch (err) {
    set({ error: messageOf(err) });
  }
}

/* ---------------------------------------------------- Google and email */

/**
 * Asks Privy for something and says what went wrong.
 * @param {string} otherwise What to say when the failure says nothing.
 * @param {(privy:typeof import("./privy.js")) => Promise<void>} ask
 */
async function askPrivy(otherwise, ask) {
  if (state.asking) return;
  set({ asking: PRIVY, error: null });
  try {
    await ask(await loadPrivy());
  } catch (err) {
    set({ asking: null, error: messageOf(err, otherwise), open: true });
  }
}

/**
 * Connects the wallet somebody has just signed in to. Its owner signs for it like for any other.
 * @param {FoundWallet & { account:string }} made
 */
async function adopt({ account: address, ...found }) {
  const account = firstAccount([address]);
  if (!account) throw new Error("The wallet gave no address.");
  try {
    await sign(found, account);
  } catch (err) {
    await found.leave().catch(() => {});
    throw err;
  }
  await attach(found, account);
  await switchChain();
  // A new wallet is empty, so show its owner the address to fund.
  set({ asking: null, email: null, open: true, version: state.version + 1 });
}

/** Goes to Google, which sends its visitor back to this page. */
export const signInWithGoogle = () => askPrivy("Google sign-in did not start.", (privy) => privy.goToGoogle());

/** The way back from Google: the answer is in the address. */
function comeBack() {
  const here = new URL(location.href);
  const [code, stateCode] = ["privy_oauth_code", "privy_oauth_state"].map((name) => here.searchParams.get(name));
  for (const name of [...here.searchParams.keys()]) if (name.startsWith("privy_oauth_")) here.searchParams.delete(name);
  // It works once, so it must not be there for a reload.
  history.replaceState(history.state, "", here);
  return askPrivy("Google sign-in did not finish. Try again.", async (privy) => {
    const late = new Promise((_, fail) => setTimeout(() => fail(new Error("Google sign-in did not finish. Try again.")), RETURN_TIMEOUT_MS));
    if (code === "error" || stateCode === null) throw new Error("Google sign-in did not finish. Try again.");
    await adopt(await Promise.race([privy.walletFromGoogle(code, stateCode), late]));
  });
}

/** @param {boolean} on Shows the field for an email address, or goes back to the wallets. */
export const chooseEmail = (on) => set({ email: on ? { sentTo: null } : null, error: null });

/** @param {string} address */
export const sendCode = (address) =>
  askPrivy("The code could not be sent.", async (privy) => {
    await privy.sendCode(address);
    set({ asking: null, email: { sentTo: address } });
  });

/** @param {string} code */
export const enterCode = (code) =>
  askPrivy("Email sign-in did not finish.", async (privy) => {
    await adopt(await privy.walletFromEmail(state.email.sentTo, code));
  });

/** Picks up the wallet of the last visit, if it is still signed in and signed for. Asks and shows nothing. */
async function restore() {
  try {
    const privy = await loadPrivy();
    const last = await privy.lastWallet();
    const signed = remembered();
    if (!last || !signed || !sameAccount(signed.account, last.account)) return remember(null);
    const { account, ...found } = last;
    if (!state.connection) await attach(found, account);
  } catch {
    // Privy cannot be reached. The signature stays for the next page.
  }
}

/* --------------------------------------------------------------- leave */

/** Forgets the wallet and the signature here. */
function forget() {
  unwatch();
  unwatch = () => {};
  remember(null);
  set({ connection: null, error: null });
}

/** Forgets the wallet, and has the wallet forget this page, so that the next connection asks for everything again. */
export function disconnect() {
  const { connection } = state;
  forget();
  if (!connection) return;
  const left = connection.leave
    ? connection.leave()
    : // Not every wallet knows this request. The signature is asked for again either way.
      connection.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] });
  left.catch(() => {});
}

/** @param {boolean} open */
export const openWallet = (open) => set({ open, error: null, email: null, version: open ? state.version + 1 : state.version });
export const holdingsChanged = () => set({ version: state.version + 1 });

/* ------------------------------------------------------------ holdings */

/**
 * @typedef {object} HoldingState
 * @property {Holding | null} holding
 * @property {boolean} failed
 */

/** @type {HoldingState} */
const UNREAD = { holding: null, failed: false };
const holdings = new Map();

/**
 * What the connected account holds of `token`; of ETH for null. The first call
 * starts reading, and whoever follows the wallet hears when the answer is in.
 * @param {Address | null} token
 * @returns {HoldingState}
 */
export function holdingOf(token) {
  const { connection, version } = state;
  if (!connection?.onChain) return UNREAD;
  const { provider, account } = connection;
  const owner = `${connection.id}:${account}`;
  const known = holdings.get(token);
  if (known?.owner === owner && known.version === version) return known.read;
  // While it is read again, the last figure of the same account stays.
  const entry = { owner, version, read: known?.owner === owner ? known.read : UNREAD };
  holdings.set(token, entry);
  const done = (read) => {
    if (holdings.get(token) !== entry) return;
    entry.read = read;
    set({});
  };
  loadSdk()
    .then(({ readHolding }) => readHolding(provider, account, token))
    .then(
      (holding) => done({ holding, failed: false }),
      () => done({ holding: null, failed: true }),
    );
  return entry.read;
}
