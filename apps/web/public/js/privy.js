import { erc20Abi, kizuiRouterAbi } from "@kizui/sdk/abis.js";
import { robinhoodViemChain } from "@kizui/sdk/client.js";
import { formatFixed } from "@kizui/sdk/format.js";
import Privy, { getUserEmbeddedEthereumWallet, LocalStorage } from "@privy-io/js-sdk-core";
import { decodeFunctionData } from "viem";
import { h } from "./dom.js";
import { shortAddress } from "./format.js";
import { button, dataRows } from "./parts.js";
import { CONTRACTS, explorerAddress, GOOGLE_ICON, PRIVY_APP_ID } from "./site.js";
import { PRIVY } from "./wallet.js";

/** @import { FoundWallet } from "./wallet.js" */

/*
 * Sign-in with Google or by email. Privy keeps the key of the wallet it makes
 * in a page of its own, which stands here as a frame nobody sees. This file is
 * the only one that imports Privy. It is large, so wallet.js loads it when
 * somebody asks for it.
 *
 * That frame signs whatever it is sent, so the question to the owner is asked here.
 */

/** The frame Privy signs in, and everything that goes through it. */
async function open() {
  const privy = new Privy({ appId: PRIVY_APP_ID, storage: new LocalStorage(), supportedChains: [robinhoodViemChain] });
  await privy.initialize();
  const src = await privy.embeddedWallet.getURLAsync();
  const { origin } = new URL(src);
  const frame = h("iframe", { src, hidden: true, title: "Privy", tabindex: "-1", "aria-hidden": "true" });
  const loaded = new Promise((done) => frame.addEventListener("load", done, { once: true }));
  document.body.append(frame);
  await loaded;
  addEventListener("message", (e) => {
    if (e.origin !== origin || e.source !== frame.contentWindow) return;
    try {
      privy.embeddedWallet.onMessage(typeof e.data === "string" ? JSON.parse(e.data) : e.data);
    } catch {
      // Not a message for the wallet.
    }
  });
  privy.setMessagePoster({
    postMessage: (message, _target, transfer) => frame.contentWindow.postMessage(message, origin, transfer ? [transfer].flat() : undefined),
    reload() {
      frame.src = src;
    },
  });
  return privy;
}

let opening = null;

/** @returns {Promise<Privy>} */
function ready() {
  opening ??= open().catch((err) => {
    opening = null;
    throw err;
  });
  return opening;
}

/** Somebody who chooses Google or email means to sign in now, not to get the last account back. */
async function signedOut() {
  const privy = await ready();
  if (await privy.getAccessToken()) await privy.auth.logout();
  return privy;
}

/** Leaves this page for Google's. */
export async function goToGoogle() {
  const privy = await signedOut();
  const { url } = await privy.auth.oauth.generateURL("google", location.href);
  location.assign(url);
}

/**
 * @param {string} code
 * @param {string} state
 */
export async function walletFromGoogle(code, state) {
  const privy = await ready();
  const { user } = await privy.auth.oauth.loginWithCode(code, state, "google");
  return walletOf(privy, user);
}

/** @param {string} address */
export async function sendCode(address) {
  const privy = await signedOut();
  await privy.auth.email.sendCode(address);
}

/**
 * @param {string} address
 * @param {string} code
 */
export async function walletFromEmail(address, code) {
  const privy = await ready();
  const { user } = await privy.auth.email.loginWithCode(address, code);
  return walletOf(privy, user);
}

/** The wallet of the last visit. null when its sign-in has run out. */
export async function lastWallet() {
  const privy = await ready();
  if (!(await privy.getAccessToken())) return null;
  const { user } = await privy.user.get();
  return walletOf(privy, user);
}

/**
 * @param {Privy} privy
 * @param {object} signedIn
 * @returns {Promise<FoundWallet & { account:string }>}
 */
async function walletOf(privy, signedIn) {
  let user = signedIn;
  // Signed in for the first time.
  if (!getUserEmbeddedEthereumWallet(user)) ({ user } = await privy.embeddedWallet.createEthereumWallet({}));
  const wallet = getUserEmbeddedEthereumWallet(user);
  if (!wallet) throw new Error("Your wallet could not be made.");
  const provider = await privy.embeddedWallet.getEthereumProvider({ wallet, entropyId: wallet.address, entropyIdVerifier: "ethereum-address-verifier" });
  const google = user.linked_accounts.some((a) => a.type === "google_oauth");
  const name = google ? "Google wallet" : "Email wallet";
  return {
    id: PRIVY,
    name,
    icon: google ? GOOGLE_ICON : null,
    account: wallet.address,
    provider: {
      async request(args) {
        if (ASKED.has(args.method) && !(await ask(name, args))) throw Object.assign(new Error("The owner declined."), { code: 4001 });
        return provider.request(args);
      },
      on: (event, listener) => provider.on?.(event, listener),
      removeListener: (event, listener) => provider.removeListener?.(event, listener),
    },
    exportKey: () => showKey(privy, wallet),
    leave: () => privy.auth.logout({ userId: user.id }),
  };
}

/* ------------------------------------------------- asking the owner */

const ASKED = new Set(["personal_sign", "eth_sign", "eth_signTypedData_v4", "eth_signTransaction", "eth_sendTransaction", "secp256k1_sign", "wallet_sendCalls"]);

/**
 * A window on top of everything else. Resolves once it is closed, with whatever it was closed with.
 * @param {string} title
 * @param {(close:(answer:string) => void) => unknown[]} inside
 * @returns {Promise<string>}
 */
function ownWindow(title, inside) {
  return new Promise((resolve) => {
    const dialog = h("dialog", { class: "lightbox wallet-box", "aria-label": title });
    dialog.append(
      h("div", { class: "plate" }, h("div", { class: "lightbox-head" }, h("h2", null, title), button("Close", { onclick: () => dialog.close("") })), inside((answer) => dialog.close(answer))),
    );
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * Shows the owner what is to be signed or sent, as it is.
 * @param {string} name
 * @param {{ method:string, params?:unknown[] }} request
 * @returns {Promise<boolean>}
 */
async function ask(name, { method, params = [] }) {
  const sends = method === "eth_sendTransaction" || method === "eth_signTransaction";
  const answer = await ownWindow(name, (close) => [
    h("h3", null, sends ? "Send this transaction?" : "Sign this message?"),
    sends ? transaction(params[0]) : h("pre", { class: "formula", tabindex: "0" }, h("code", null, method === "personal_sign" ? textOf(params[0]) : JSON.stringify(params, null, 2))),
    h("p", { class: "note" }, sends ? "Gas is paid in ETH on Robinhood Chain. The amounts in the call are in the token's smallest unit." : "This costs nothing and moves nothing."),
    h("div", { class: "line" }, button(sends ? "Confirm" : "Sign", { primary: true, onclick: () => close("yes") }), button("Decline", { onclick: () => close("") })),
  ]);
  return answer === "yes";
}

/** @param {{ to?:string, value?:string | bigint, data?:string }} tx */
function transaction({ to, value, data }) {
  const contract = CONTRACTS.find((c) => c.address.toLowerCase() === to?.toLowerCase());
  const call = callOf(data);
  return dataRows([
    ["To", to ? h("a", { href: explorerAddress(to), target: "_blank", rel: "noreferrer", title: to }, contract ? `${contract.name}, ${shortAddress(to)}` : shortAddress(to)) : "a new contract"],
    ["ETH sent along", formatFixed(BigInt(value ?? 0), 18, { suffix: " ETH" })],
    ...(call ? [["Call", call.name], ...call.args] : []),
  ]);
}

/**
 * What a transaction asks a contract to do. null when it carries no call.
 * @param {string} [data]
 * @returns {{ name:string, args:Array<[string, string]> } | null}
 */
function callOf(data) {
  if (!data || data === "0x") return null;
  const abi = [...erc20Abi, ...kizuiRouterAbi];
  try {
    const { functionName, args = [] } = decodeFunctionData({ abi, data });
    const { inputs } = abi.find((item) => item.type === "function" && item.name === functionName);
    return { name: functionName, args: args.map((arg, i) => [inputs[i].name || `argument ${i + 1}`, String(arg)]) };
  } catch {
    return { name: "unknown", args: [["Data", data]] };
  }
}

/** @param {string} text A message as it is or, as most wallets take it, in hexadecimal. */
function textOf(text) {
  if (!/^0x([0-9a-f]{2})*$/i.test(text)) return text;
  return new TextDecoder().decode(Uint8Array.from(text.slice(2).match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)));
}

/* ---------------------------------------------------------- the key */

/**
 * Privy's own page puts the key on the clipboard. It stands in a frame, so this page never sees the key.
 * @param {Privy} privy
 * @param {object} wallet
 */
async function showKey(privy, wallet) {
  const page = new URL(await privy.embeddedWallet.getURLAsync());
  const token = await privy.getAccessToken();
  page.pathname += "/export";
  const styles = getComputedStyle(document.documentElement);
  const colour = (name) => styles.getPropertyValue(name).trim();
  const unified = Boolean(wallet.id);
  for (const [name, value] of Object.entries({
    ...(unified
      ? { v: "1-unified", wallet_id: wallet.id }
      : { v: "1", entropy_id: wallet.address, entropy_id_verifier: "ethereum-address-verifier", hd_wallet_index: String(wallet.wallet_index ?? 0) }),
    chain_type: "ethereum",
    width: "320px",
    phrase_export: "false",
    phrase_display: "false",
    colorScheme: "light",
    background: colour("--bg"),
    background2: colour("--panel"),
    foreground: colour("--ink"),
    foreground3: colour("--ink-dim"),
    foregroundAccent: colour("--on-forest"),
    accent: colour("--forest"),
    accentDark: colour("--forest"),
    success: colour("--good"),
  })) {
    page.searchParams.set(name, value);
  }
  page.hash = new URLSearchParams({ token }).toString();
  await ownWindow("Export the key", () => [
    h("p", null, "Whoever has this key can move everything in the wallet. Keep it to yourself, and paste it only into a wallet you trust."),
    h("iframe", { src: page.href, class: "key-frame", title: "Copy the key", allow: "clipboard-write self *" }),
    h("p", { class: "note" }, "The button above is Privy's own. Kizui never sees the key."),
  ]);
}
