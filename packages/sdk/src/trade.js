import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  custom,
  getAddress,
  parseEventLogs,
  verifyMessage,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import { erc20Abi, kizuiRouterAbi } from "./abis.js";
import { robinhoodChain } from "./chain.js";
import { robinhoodViemChain } from "./client.js";
import { DEFAULT_FEE_TIERS } from "./discovery.js";

/**
 * @import { Address, Hash, PublicClient } from "viem"
 * @import { RouterCall } from "./quote.js"
 * @import { FeeTier } from "./types.js"
 */

/*
 * Sends a route through the owner's own wallet. No key is ever seen here: every
 * transaction goes to the wallet, which asks its owner first. The chain is read
 * through the wallet too, so what is checked is what the wallet will act on.
 */

/**
 * An EIP-1193 provider: what every wallet offers a page.
 * @typedef {object} WalletProvider
 * @property {(args:{ method:string, params?:unknown }) => Promise<unknown>} request
 * @property {(event:string, listener:(...args:any[]) => void) => unknown} [on]
 * @property {(event:string, listener:(...args:any[]) => void) => unknown} [removeListener]
 */

/**
 * PENDING: sent, but not seen in a block yet. It may still go through: do not send another.
 * @typedef {"REJECTED" | "BAD_CALL" | "WRONG_CHAIN" | "LOW_BALANCE" | "NO_GAS" | "LOW_APPROVAL" | "EXPIRED" | "PRICE_MOVED" | "REVERTED" | "PENDING" | "WALLET"} TradeCode
 */

export class TradeError extends Error {
  /**
   * @param {TradeCode} code
   * @param {string} message
   * @param {Hash | null} [hash]
   */
  constructor(code, message, hash = null) {
    super(message);
    this.name = "TradeError";
    this.code = code;
    this.hash = hash;
  }
}

/** @typedef {{ at:"checking" } | { at:"approve" } | { at:"approving", hash:Hash } | { at:"confirm" } | { at:"swapping", hash:Hash }} TradeStep */

/**
 * @typedef {object} RoutedTrade
 * @property {WalletProvider} provider
 * @property {Address} account
 * @property {RouterCall} call
 * @property {(step:TradeStep) => void} [onStep]
 */

/**
 * @typedef {object} TradeResult
 * @property {Hash} hash
 * @property {bigint} amountOutRaw What arrived, read from the transfers in the receipt.
 */

/**
 * @typedef {object} Holding
 * @property {bigint} raw
 * @property {number} decimals
 */

/** A swap signed this close to its deadline would likely miss it. */
const MIN_SECONDS_LEFT = 30n;
const RECEIPT_TIMEOUT_MS = 120_000;
const POLL_MS = 1_000;
/** A wallet's RPC can answer from a node that has not seen the approval yet. */
const ALLOWANCE_READS = 6;

const CHAIN_HEX = `0x${robinhoodChain.chainId.toString(16)}`;

/**
 * Finds an error code anywhere in a chain of causes.
 * @param {unknown} err
 * @param {number} code
 * @returns {boolean}
 */
function hasCode(err, code) {
  for (let e = err, depth = 0; typeof e === "object" && e !== null && depth < 10; depth++) {
    const at = e;
    if (at.code === code || at.data?.originalError?.code === code) return true;
    e = at.cause;
  }
  return false;
}

/**
 * The owner said no in the wallet.
 * @param {unknown} err
 * @returns {boolean}
 */
export const isRejection = (err) => hasCode(err, 4001) || hasCode(err, 5000);

/**
 * @param {WalletProvider} provider
 * @returns {Promise<boolean>}
 */
export async function onRobinhoodChain(provider) {
  return BigInt((await provider.request({ method: "eth_chainId" }))) === BigInt(robinhoodChain.chainId);
}

/**
 * Asks the wallet to move to Robinhood Chain, and to add the chain if it does not know it.
 * @param {WalletProvider} provider
 * @returns {Promise<void>}
 */
export async function switchToRobinhoodChain(provider) {
  if (await onRobinhoodChain(provider)) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
  } catch (err) {
    if (isRejection(err)) throw new TradeError("REJECTED", "You declined the switch to Robinhood Chain in your wallet.");
    // 4902 means the chain is unknown, but not every wallet says so. Adding a known chain is harmless.
    try {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: CHAIN_HEX,
            chainName: robinhoodViemChain.name,
            nativeCurrency: robinhoodViemChain.nativeCurrency,
            rpcUrls: [robinhoodChain.rpcUrl],
            blockExplorerUrls: [robinhoodChain.explorerUrl],
          },
        ],
      });
      // Some wallets add a chain without moving to it.
      if (!(await onRobinhoodChain(provider))) {
        await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
      }
    } catch (added) {
      if (isRejection(added)) throw new TradeError("REJECTED", "You declined Robinhood Chain in your wallet.");
      throw new TradeError("WRONG_CHAIN", "This wallet could not move to Robinhood Chain. Add it in the wallet, chain 4663, and try again.");
    }
  }
  if (!(await onRobinhoodChain(provider))) throw new TradeError("WRONG_CHAIN", "The wallet is still on another chain. Switch it to Robinhood Chain.");
}

/**
 * @param {WalletProvider} provider
 * @returns {PublicClient}
 */
const reader = (provider) =>
  createPublicClient({ chain: robinhoodViemChain, transport: custom(provider), pollingInterval: POLL_MS });

/**
 * Asks the owner to sign that the account is theirs (EIP-4361), and checks the
 * signature. It sends nothing and allows nothing to be spent. Throws TradeError.
 * @param {object} options
 * @param {WalletProvider} options.provider
 * @param {Address} options.account
 * @param {string} options.origin The page that asks. A wallet warns its owner if this is not the page they are on.
 * @param {string} options.statement
 * @param {Date} options.expiresAt
 * @returns {Promise<void>}
 */
export async function signIn({
  provider,
  account,
  origin,
  statement,
  expiresAt,
}) {
  const address = getAddress(account);
  const message = createSiweMessage({
    address,
    chainId: robinhoodChain.chainId,
    domain: new URL(origin).host,
    uri: origin,
    version: "1",
    nonce: generateSiweNonce(),
    issuedAt: new Date(),
    expirationTime: expiresAt,
    statement,
  });
  let signature;
  try {
    const wallet = createWalletClient({ account: address, transport: custom(provider, { retryCount: 0 }) });
    signature = await wallet.signMessage({ message });
  } catch (err) {
    if (isRejection(err)) throw new TradeError("REJECTED", "You declined the signature, so the wallet is not connected.");
    throw explain(err);
  }
  const genuine =
    (await verifyMessage({ address, message, signature }).catch(() => false)) ||
    // A wallet that is a contract has no key of its own, so the chain is asked.
    (await reader(provider).verifyMessage({ address, message, signature }).catch(() => false));
  if (!genuine) throw new TradeError("WALLET", "The signature is not from this account, so the wallet is not connected.");
}

/**
 * What an account holds of a token; of ETH when `token` is null. The wallet must be on Robinhood Chain.
 * @param {WalletProvider} provider
 * @param {Address} account
 * @param {Address | null} token
 * @returns {Promise<Holding>}
 */
export async function readHolding(provider, account, token) {
  const client = reader(provider);
  if (token === null) return { raw: await client.getBalance({ address: account }), decimals: 18 };
  const [raw, decimals] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
  ]);
  return { raw, decimals };
}

/**
 * Reads back the call the API sends as text. Throws BAD_CALL for anything but a
 * complete buy or sell with a minimum output above zero.
 * @param {object} call
 * @param {string} call.signature
 * @param {string[]} call.args
 * @returns {RouterCall}
 */
export function parseRouterCall(call) {
  const bad = (what) => new TradeError("BAD_CALL", `The route is not usable: ${what}.`);
  const functionName = /^(buyStock|sellStock)\(address,uint24,uint256,uint256,uint256\)$/.exec(call.signature)?.[1];
  if (functionName !== "buyStock" && functionName !== "sellStock") throw bad("unknown function");
  if (call.args.length !== 5) throw bad("wrong number of arguments");
  let stock;
  try {
    stock = getAddress(call.args[0]);
  } catch {
    throw bad("the token address is malformed");
  }
  if (!call.args.slice(1).every((a) => /^\d+$/.test(a))) throw bad("an amount is not a whole number");
  const fee = DEFAULT_FEE_TIERS.find((tier) => String(tier) === call.args[1]);
  if (fee === undefined) throw bad("unknown fee tier");
  const [amountIn, minOut, deadline] = call.args.slice(2).map(BigInt);
  if (amountIn <= 0n || minOut <= 0n) throw bad("an amount is zero");
  return { functionName, args: [stock, fee, amountIn, minOut, deadline] };
}

/**
 * @param {unknown} err
 * @param {Hash | null} [hash]
 * @returns {TradeError}
 */
function explain(err, hash = null) {
  if (err instanceof TradeError) return err;
  if (isRejection(err)) return new TradeError("REJECTED", "You declined it in your wallet. Nothing was sent.");
  if (err instanceof WaitForTransactionReceiptTimeoutError) {
    return new TradeError("PENDING", "The transaction was sent but is not in a block yet. Check it on the explorer before you try again.", hash);
  }
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
    const name = revert?.data?.errorName;
    if (name === "InsufficientOutput") return new TradeError("PRICE_MOVED", "The price moved past your slippage. Nothing was swapped. Try again with a new quote.", hash);
    if (name === "DeadlinePassed") return new TradeError("EXPIRED", "The quote ran out of time. Nothing was swapped. Try again with a new quote.", hash);
    if (revert) return new TradeError("REVERTED", `The swap would fail: ${name ?? revert.reason ?? "the contract refused it"}. Nothing was swapped.`, hash);
    if (/insufficient funds/i.test(err.message)) return new TradeError("NO_GAS", "This wallet does not have enough ETH on Robinhood Chain to pay for gas.", hash);
    return new TradeError("WALLET", err.shortMessage, hash);
  }
  const message = err?.message;
  return new TradeError("WALLET", typeof message === "string" && message ? message : "The wallet returned an error.", hash);
}

/**
 * Approves exactly what the swap spends, if it is not approved already, then
 * swaps. Every check that can be made before the owner signs is made first.
 * Throws TradeError and nothing else.
 * @param {RoutedTrade} options
 * @returns {Promise<TradeResult>}
 */
export async function executeRoute({ provider, account, call, onStep = () => {} }) {
  let sent = null;
  try {
    onStep({ at: "checking" });
    await switchToRobinhoodChain(provider);

    const router = robinhoodChain.kizuiRouter;
    const [stock, , amountIn, , deadline] = call.args;
    const [tokenIn, tokenOut] = call.functionName === "buyStock" ? [robinhoodChain.usdg, stock] : [stock, robinhoodChain.usdg];
    const client = reader(provider);
    const wallet = createWalletClient({ account, chain: robinhoodViemChain, transport: custom(provider) });

    const allowance = () => client.readContract({ address: tokenIn, abi: erc20Abi, functionName: "allowance", args: [account, router] });
    const stillOpen = async () => {
      const { timestamp } = await client.getBlock();
      if (deadline < timestamp + MIN_SECONDS_LEFT) throw new TradeError("EXPIRED", "The quote ran out of time. Nothing was swapped. Try again with a new quote.");
    };
    /** Waits for a transaction to be in a block, and for it to be the one that was sent. */
    const settle = async (hash) => {
      let cancelled = false;
      const receipt = await client.waitForTransactionReceipt({
        hash,
        timeout: RECEIPT_TIMEOUT_MS,
        onReplaced: ({ reason }) => {
          cancelled = reason !== "repriced";
        },
      });
      if (cancelled) throw new TradeError("REJECTED", "You replaced the transaction in your wallet.", receipt.transactionHash);
      return receipt;
    };

    const [held, gas] = await Promise.all([
      client.readContract({ address: tokenIn, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
      client.getBalance({ address: account }),
    ]);
    if (held < amountIn) throw new TradeError("LOW_BALANCE", "This wallet does not hold enough for this trade on Robinhood Chain.");
    if (gas === 0n) throw new TradeError("NO_GAS", "This wallet has no ETH on Robinhood Chain to pay for gas.");
    await stillOpen();

    if ((await allowance()) < amountIn) {
      onStep({ at: "approve" });
      sent = await wallet.writeContract({ address: tokenIn, abi: erc20Abi, functionName: "approve", args: [router, amountIn] });
      onStep({ at: "approving", hash: sent });
      const receipt = await settle(sent);
      if (receipt.status !== "success") throw new TradeError("REVERTED", "The approval failed on chain. Nothing was swapped.", receipt.transactionHash);
      sent = null;
      // The owner can lower the amount in the wallet, so read it back.
      for (let i = 1; (await allowance()) < amountIn; i++) {
        if (i === ALLOWANCE_READS) throw new TradeError("LOW_APPROVAL", "The approval is for less than this trade needs. Approve the full amount and try again.");
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      await stillOpen();
    }

    // A dry run, so that a swap that would fail is never offered for signing.
    const { request } = await client.simulateContract({ account, address: router, abi: kizuiRouterAbi, functionName: call.functionName, args: call.args });
    onStep({ at: "confirm" });
    sent = await wallet.writeContract(request);
    onStep({ at: "swapping", hash: sent });
    const receipt = await settle(sent);
    if (receipt.status !== "success") throw new TradeError("REVERTED", "The swap failed on chain, most likely because the price moved. Your tokens were not spent, only gas.", receipt.transactionHash);

    const amountOutRaw = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
      .filter((log) => getAddress(log.address) === getAddress(tokenOut) && getAddress(log.args.to) === getAddress(account))
      .reduce((sum, log) => sum + log.args.value, 0n);
    return { hash: receipt.transactionHash, amountOutRaw };
  } catch (err) {
    throw explain(err, sent);
  }
}
