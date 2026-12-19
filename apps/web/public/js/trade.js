import { robinhoodChain } from "@kizui/sdk/chain.js";
import { formatFixed } from "@kizui/sdk/format.js";
import { h } from "./dom.js";
import { decimalsOf, exact } from "./format.js";
import { button, dataRows } from "./parts.js";
import { bestOf, readingOf } from "./route.js";
import { explorerTx } from "./site.js";
import { holdingOf, holdingsChanged, openWallet, wallet } from "./wallet.js";
import { holdingText } from "./wallet-box.js";

/**
 * @import { TradeStep } from "@kizui/sdk/trade.js"
 * @import { RouteQuote } from "./api.js"
 */

/**
 * @typedef {{ at:"idle" }
 *   | { at:"busy", what:string, step:TradeStep }
 *   | { at:"done", what:string, hash:string, got:string }
 *   | { at:"failed", what:string, hash:string | null, message:string, pending:boolean }} Progress
 */

/**
 * A token amount, cut to six places: never more than there is.
 * @param {string | null} text
 */
const units = (text) => formatFixed(exact(text), 18, { maxFraction: 6 });

/**
 * Units of a trade: what goes out and what comes in.
 * @param {RouteQuote} quote
 */
const sides = (quote) => {
  const buying = quote.side === "buy";
  return {
    verb: buying ? "Buy" : "Sell",
    tokenIn: buying ? robinhoodChain.usdg : quote.token,
    unitIn: buying ? "USDG" : quote.symbol,
    unitOut: buying ? quote.symbol : "USDG",
  };
};

const SAY = {
  checking: "Checking your balance and the route.",
  approve: "Step 1 of 2. In your wallet, let KizuiRouter spend exactly this amount.",
  approving: "Step 1 of 2. Waiting for the approval to be in a block.",
  confirm: "Confirm the swap in your wallet.",
  swapping: "Waiting for the swap to be in a block.",
};

/**
 * Sends routes one at a time. It belongs to the desk, so a new quote or another stock does not lose a trade under way.
 * @param {() => void} redraw Called whenever the trade moves on.
 */
export function makeTrade(redraw) {
  /** @type {Progress} */
  let progress = { at: "idle" };
  const move = (next) => {
    progress = next;
    redraw();
  };

  /** @param {RouteQuote} quote */
  async function send(quote) {
    const { connection } = wallet();
    const best = bestOf(quote);
    if (!connection || !best?.routerCall || progress.at === "busy") return;
    const { verb, unitIn, unitOut } = sides(quote);
    const what = `${verb} ${quote.symbol}, ${units(best.amountIn)} ${unitIn}`;
    move({ at: "busy", what, step: { at: "checking" } });
    let known = null;
    try {
      const { executeRoute, parseRouterCall, TradeError } = await import("@kizui/sdk/trade.js");
      try {
        const call = parseRouterCall(best.routerCall);
        // Read before anything is sent, so that nothing can go wrong in telling what arrived.
        const decimals = decimalsOf(best.minAmountOut, best.routerCall.args[3]);
        const { hash, amountOutRaw } = await executeRoute({
          provider: connection.provider,
          account: connection.account,
          call,
          onStep: (step) => move({ at: "busy", what, step }),
        });
        move({ at: "done", what, hash, got: `${formatFixed(amountOutRaw, decimals, { maxFraction: 6 })} ${unitOut}` });
      } catch (err) {
        known = err instanceof TradeError ? err : null;
        throw err;
      }
    } catch {
      move({
        at: "failed",
        what,
        hash: known?.hash ?? null,
        message: known?.message ?? "Something went wrong before the wallet was asked.",
        pending: known?.code === "PENDING",
      });
    } finally {
      holdingsChanged();
    }
  }

  /** How the last trade is going. */
  function progressPanel() {
    if (progress.at === "idle") return null;
    const busy = progress.at === "busy";
    const hash = busy ? progress.step.hash : progress.hash;
    const mood = progress.at === "done" ? " done" : progress.at === "failed" && !progress.pending ? " failed" : "";
    return h(
      "div",
      { class: `panel trade${mood}`, role: "status", key: "trade" },
      h("span", { class: "caption" }, progress.what),
      h("p", null, busy ? SAY[progress.step.at] : progress.at === "done" ? `Done. ${progress.got} arrived in your wallet.` : progress.message),
      h(
        "div",
        { class: "line" },
        hash && h("a", { href: explorerTx(hash), target: "_blank", rel: "noreferrer" }, "See the transaction"),
        !busy && button("Dismiss", { onclick: () => move({ at: "idle" }) }),
      ),
    );
  }

  /**
   * The button that trades, with what it will cost and bring in beside it.
   * @param {RouteQuote} quote
   */
  function execute(quote) {
    const { connection } = wallet();
    const busy = progress.at === "busy";
    const best = bestOf(quote);
    const { verb, tokenIn, unitIn, unitOut } = sides(quote);
    const call = best?.routerCall ?? null;
    const held = holdingOf(tokenIn);
    const short = call !== null && held.holding !== null && held.holding.raw < BigInt(call.args[2]);
    return h(
      "div",
      { class: "panel", key: "execute" },
      h("span", { class: "caption" }, `${verb} ${quote.symbol}`),
      call &&
        dataRows([
          ["You pay", `${units(best.amountIn)} ${unitIn}`],
          ["You receive about", `${units(best.quotedOutput)} ${unitOut}`],
          ["You receive at least", `${units(best.minAmountOut)} ${unitOut}`],
          ...(connection?.onChain ? [["You hold", holdingText(held, unitIn, 6)]] : []),
        ]),
      h(
        "div",
        { class: "execute" },
        connection
          ? button(busy ? "In progress" : `${verb} ${quote.symbol}`, { primary: true, disabled: call === null || busy || short, "aria-describedby": "trade-note", onclick: () => void send(quote) })
          : button(`Connect wallet to ${verb.toLowerCase()}`, { primary: true, "aria-describedby": "trade-note", onclick: () => openWallet(true) }),
        h(
          "p",
          { id: "trade-note" },
          call === null
            ? "No pool that KizuiRouter can use fills this size."
            : short
              ? `This wallet does not hold enough ${unitIn} on Robinhood Chain for this size.`
              : readingOf(quote).sentence,
        ),
      ),
      h(
        "p",
        { class: "note" },
        "Your wallet asks you up to twice: to allow exactly this amount, then to swap it. If less than the minimum would arrive, the swap is undone.",
      ),
    );
  }

  return { progressPanel, execute };
}
