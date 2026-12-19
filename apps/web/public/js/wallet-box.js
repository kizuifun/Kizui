import { robinhoodChain } from "@kizui/sdk/chain.js";
import { formatFixed } from "@kizui/sdk/format.js";
import { copyButton } from "./copy.js";
import { fill, h } from "./dom.js";
import { shortAddress } from "./format.js";
import { button, dataRows, field, tokenLogo } from "./parts.js";
import { explorerAddress, GOOGLE_ICON, PRIVY_APP_ID } from "./site.js";
import { chooseEmail, connect, disconnect, enterCode, followWallet, holdingOf, openWallet, PRIVY, sendCode, signInWithGoogle, switchChain } from "./wallet.js";

/** @import { Connection, HoldingState, WalletState } from "./wallet.js" */

/**
 * Wallets to offer where none was found. The icons are the makers' own, from their app store pages. `app` opens
 * this page inside the wallet's own browser, for a phone.
 * @type {Array<{ id:string, icon:string, name:string, get:string, app:((url:URL) => string) | null }>}
 */
const KNOWN = [
  {
    id: "io.metamask",
    icon: "/wallets/metamask.png",
    name: "MetaMask",
    get: "https://metamask.io/download",
    app: (url) => `https://metamask.app.link/dapp/${url.host}${url.pathname}${url.search}`,
  },
  {
    id: "com.coinbase.wallet",
    icon: "/wallets/coinbase.png",
    name: "Coinbase Wallet",
    get: "https://www.coinbase.com/wallet/downloads",
    app: (url) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(url.href)}`,
  },
  {
    id: "com.trustwallet.app",
    icon: "/wallets/trust.png",
    name: "Trust Wallet",
    get: "https://trustwallet.com/download",
    app: (url) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(url.href)}`,
  },
  {
    id: "com.okex.wallet",
    icon: "/wallets/okx.png",
    name: "OKX Wallet",
    get: "https://web3.okx.com/download",
    app: (url) => `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url.href)}`)}`,
  },
  { id: "io.rabby", icon: "/wallets/rabby.png", name: "Rabby", get: "https://rabby.io/", app: null },
];

const TOUCH = "(hover: none) and (pointer: coarse)";

/**
 * @param {HoldingState} state
 * @param {string} unit
 * @param {number} places
 * @returns {string}
 */
export function holdingText({ holding, failed }, unit, places) {
  if (holding) return formatFixed(holding.raw, holding.decimals, { maxFraction: places, suffix: ` ${unit}` });
  return failed ? "could not be read" : "reading";
}

/** From public/wallets, or a data URI the wallet handed over. */
const walletIcon = (icon, name) =>
  h("span", { class: "wallet-icon", "aria-hidden": "true" }, icon ? h("img", { src: icon, alt: "", width: 28, height: 28 }) : name.charAt(0));

/** An envelope, for signing in by email. */
const mailIcon = () =>
  h(
    "svg",
    { viewBox: "0 0 24 24", width: 20, height: 20, "aria-hidden": "true", focusable: "false" },
    h("path", { d: "M3 5.5h18v13H3zM3 6.5l9 7 9-7", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linejoin": "round" }),
  );

/** What is in the two fields of the email sign-in. */
const typed = { address: "", code: "" };

/** @param {WalletState} state */
function emailSteps({ email, asking }) {
  const sent = email.sentTo !== null;
  const submit = (e) => {
    e.preventDefault();
    if (sent) void enterCode(typed.code);
    else void sendCode(typed.address);
  };
  return h(
    "form",
    { class: "stack", key: sent ? "code" : "address", onsubmit: submit },
    sent
      ? field({
          id: "email-code",
          label: `The code sent to ${email.sentTo}`,
          value: typed.code,
          onInput: (text) => {
            typed.code = text.trim();
          },
          hint: "Six digits. It can take a minute, and it may be among the spam.",
          figures: true,
          props: { autocomplete: "one-time-code", inputmode: "numeric", required: true, pattern: "[0-9]{6}", maxlength: "6" },
        })
      : field({
          id: "email-address",
          label: "Email",
          value: typed.address,
          onInput: (text) => {
            typed.address = text.trim();
          },
          hint: "Privy sends a code to it and makes a wallet for it.",
          props: { type: "email", autocomplete: "email", required: true },
        }),
    h(
      "div",
      { class: "line" },
      button(asking === PRIVY ? "One moment" : sent ? "Continue" : "Send the code", { type: "submit", primary: true, disabled: asking !== null }),
      button("Back", { disabled: asking !== null, onclick: () => chooseEmail(false) }),
    ),
  );
}

/** @param {WalletState} state */
function chooseWallet(state) {
  const { found, asking } = state;
  const touch = matchMedia(TOUCH).matches;
  const others = KNOWN.filter((k) => !found.some((w) => w.id === k.id) && (!touch || k.app));
  const busy = asking !== null;
  return [
    PRIVY_APP_ID !== null &&
      h(
        "div",
        { class: "wallet-first", key: "first" },
        button([walletIcon(GOOGLE_ICON, "Google"), asking === PRIVY ? "Opening" : "Continue with Google"], { primary: true, disabled: busy, onclick: signInWithGoogle }),
        button([mailIcon(), "Continue with email"], {
          disabled: busy,
          onclick() {
            Object.assign(typed, { address: "", code: "" });
            chooseEmail(true);
          },
        }),
        h("p", { class: "note" }, "No wallet yet? Sign in with Google or your email and Privy makes one for you."),
      ),
    found.length > 0
      ? h(
          "ul",
          { class: "wallets", key: "found" },
          found.map((w) =>
            h(
              "li",
              { key: w.id },
              h(
                "button",
                { type: "button", disabled: busy, onclick: () => void connect(w) },
                walletIcon(w.icon, w.name),
                h("span", null, w.name),
                h("span", { class: "dim" }, asking === w.id ? "Open your wallet" : "Connect"),
              ),
            ),
          ),
        )
      : h("p", { key: "none" }, touch ? "Open Kizui inside your wallet app to connect." : "No wallet was found in this browser. Install one, then reload this page."),
    (found.length === 0 || !touch) &&
      others.length > 0 &&
      h(
        "div",
        { key: "others" },
        h("h3", null, found.length > 0 ? "Other wallets" : touch ? "Open in" : "Install a wallet"),
        h(
          "ul",
          { class: "wallets" },
          others.map((k) =>
            h(
              "li",
              { key: k.id },
              h(
                "a",
                touch ? { href: k.app(new URL(location.href)) } : { href: k.get, target: "_blank", rel: "noreferrer" },
                walletIcon(k.icon, k.name),
                h("span", null, k.name),
                h("span", { class: "dim" }, touch ? "Open" : "Install"),
              ),
            ),
          ),
        ),
      ),
    h(
      "p",
      { class: "note", key: "note" },
      "Each time you connect, your wallet asks you to sign a message. It costs nothing and moves nothing, and it lasts a day or until you disconnect. Kizui never asks for a recovery phrase.",
    ),
  ];
}

const held = (token, text) => h("span", { class: "with-logo" }, tokenLogo(token), text);

/** @param {Connection} connection */
function connected(connection) {
  return [
    h(
      "div",
      { class: "account", key: "account" },
      walletIcon(connection.icon, connection.name),
      h(
        "span",
        { class: "address" },
        h("a", { href: explorerAddress(connection.account), title: connection.account }, shortAddress(connection.account)),
        copyButton(connection.account, "your address"),
      ),
    ),
    connection.onChain
      ? [
          dataRows([
            ["USDG, to buy with", held("USDG", holdingText(holdingOf(robinhoodChain.usdg), "USDG", 2))],
            ["ETH, for gas", held("ETH", holdingText(holdingOf(null), "ETH", 6))],
          ]),
          h(
            "p",
            { class: "note" },
            "To add funds, send USDG and a little ETH to this address on Robinhood Chain, chain 4663. Sent on another network, they will not show here.",
          ),
        ]
      : h(
          "div",
          { class: "panel", key: "switch" },
          h("p", null, `${connection.name} is on another chain. Kizui trades on Robinhood Chain.`),
          h("div", { class: "line" }, button("Switch to Robinhood Chain", { primary: true, onclick: () => void switchChain() })),
        ),
    h(
      "div",
      { class: "line", key: "leave" },
      connection.exportKey &&
        button("Export the key", {
          onclick() {
            openWallet(false);
            connection.exportKey().catch(() => {});
          },
        }),
      button("Disconnect", { onclick: disconnect }),
    ),
  ];
}

/** Wires the header's button and the window it opens. Both stand in partials/header.html, and the desk opens the same window. */
export function startWallet() {
  const opener = document.querySelector(".wallet-button");
  const dialog = document.querySelector("#wallet");
  const plate = dialog.firstElementChild;

  opener.onclick = () => openWallet(true);
  dialog.onclose = () => openWallet(false);
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };

  const draw = (/** @type {WalletState} */ state) => {
    const { connection, error, open, email } = state;
    opener.classList.toggle("primary", !connection);
    if (connection) {
      fill(opener, h("span", { key: "dot", class: connection.onChain ? "dot" : "dot off", "aria-hidden": "true" }), h("span", { key: "account", class: "figures" }, shortAddress(connection.account)));
    } else fill(opener, "Connect", h("span", { class: "long" }, " wallet"));
    dialog.setAttribute("aria-label", connection ? "Your wallet" : "Connect a wallet");
    fill(
      plate,
      h("div", { class: "lightbox-head", key: "head" }, h("h2", null, connection ? connection.name : "Connect a wallet"), button("Close", { onclick: () => dialog.close() })),
      error && h("p", { class: "note wrong", role: "alert", key: "error" }, error),
      // Built when it is opened, so that nothing is read for a closed window.
      open && (connection ? connected(connection) : email ? emailSteps(state) : chooseWallet(state)),
    );
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  };
  let latest;
  followWallet((state) => {
    latest = state;
    draw(state);
  });
  matchMedia(TOUCH).addEventListener("change", () => draw(latest));
}
