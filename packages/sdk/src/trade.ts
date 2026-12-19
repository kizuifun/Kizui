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
  type Address,
  type Hash,
  type PublicClient,
} from "viem";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import { erc20Abi, kizuiRouterAbi } from "./abis.js";
import { robinhoodChain } from "./chain.js";
import { robinhoodViemChain } from "./client.js";
import { DEFAULT_FEE_TIERS } from "./discovery.js";
import type { RouterCall } from "./quote.js";
import type { FeeTier } from "./types.js";

/*
 * Sends a route through the owner's own wallet. No key is ever seen here: every
 * transaction goes to the wallet, which asks its owner first. The chain is read
 * through the wallet too, so what is checked is what the wallet will act on.
 */

/** An EIP-1193 provider: what every wallet offers a page. */
export interface WalletProvider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, listener: (...args: any[]) => void): unknown;
  removeListener?(event: string, listener: (...args: any[]) => void): unknown;
}

export type TradeCode =
  | "REJECTED"
  | "BAD_CALL"
  | "WRONG_CHAIN"
  | "LOW_BALANCE"
  | "NO_GAS"
  | "LOW_APPROVAL"
  | "EXPIRED"
  | "PRICE_MOVED"
  | "REVERTED"
  /** Sent, but not seen in a block yet. It may still go through: do not send another. */
  | "PENDING"
  | "WALLET";

export class TradeError extends Error {
  readonly code: TradeCode;
  readonly hash: Hash | null;

  constructor(code: TradeCode, message: string, hash: Hash | null = null) {
    super(message);
    this.name = "TradeError";
    this.code = code;
    this.hash = hash;
  }
}

export type TradeStep =
  | { readonly at: "checking" }
  | { readonly at: "approve" }
  | { readonly at: "approving"; readonly hash: Hash }
  | { readonly at: "confirm" }
  | { readonly at: "swapping"; readonly hash: Hash };

export interface RoutedTrade {
  readonly provider: WalletProvider;
  readonly account: Address;
  readonly call: RouterCall;
  readonly onStep?: (step: TradeStep) => void;
}

export interface TradeResult {
  readonly hash: Hash;
  /** What arrived, read from the transfers in the receipt. */
  readonly amountOutRaw: bigint;
}

export interface Holding {
  readonly raw: bigint;
  readonly decimals: number;
}

/** A swap signed this close to its deadline would likely miss it. */
const MIN_SECONDS_LEFT = 30n;
const RECEIPT_TIMEOUT_MS = 120_000;
const POLL_MS = 1_000;
/** A wallet's RPC can answer from a node that has not seen the approval yet. */
const ALLOWANCE_READS = 6;

const CHAIN_HEX = `0x${robinhoodChain.chainId.toString(16)}`;

/** Finds an error code anywhere in a chain of causes. */
function hasCode(err: unknown, code: number): boolean {
  for (let e = err, depth = 0; typeof e === "object" && e !== null && depth < 10; depth++) {
    const at = e as { code?: unknown; cause?: unknown; data?: { originalError?: { code?: unknown } } };
    if (at.code === code || at.data?.originalError?.code === code) return true;
    e = at.cause;
  }
  return false;
}

/** The owner said no in the wallet. */
export const isRejection = (err: unknown): boolean => hasCode(err, 4001) || hasCode(err, 5000);

export async function onRobinhoodChain(provider: WalletProvider): Promise<boolean> {
  return BigInt((await provider.request({ method: "eth_chainId" })) as string) === BigInt(robinhoodChain.chainId);
}

/** Asks the wallet to move to Robinhood Chain, and to add the chain if it does not know it. */
export async function switchToRobinhoodChain(provider: WalletProvider): Promise<void> {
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

const reader = (provider: WalletProvider): PublicClient =>
  createPublicClient({ chain: robinhoodViemChain, transport: custom(provider as Parameters<typeof custom>[0]), pollingInterval: POLL_MS });

/**
 * Asks the owner to sign that the account is theirs (EIP-4361), and checks the
 * signature. It sends nothing and allows nothing to be spent. Throws TradeError.
 */
export async function signIn({
  provider,
  account,
  origin,
  statement,
  expiresAt,
}: {
  readonly provider: WalletProvider;
  readonly account: Address;
  /** The page that asks. A wallet warns its owner if this is not the page they are on. */
  readonly origin: string;
  readonly statement: string;
  readonly expiresAt: Date;
}): Promise<void> {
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
  let signature: Hash;
  try {
    const wallet = createWalletClient({ account: address, transport: custom(provider as Parameters<typeof custom>[0], { retryCount: 0 }) });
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

/** What an account holds of a token; of ETH when `token` is null. The wallet must be on Robinhood Chain. */
export async function readHolding(provider: WalletProvider, account: Address, token: Address | null): Promise<Holding> {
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
 */
export function parseRouterCall(call: { readonly signature: string; readonly args: readonly string[] }): RouterCall {
  const bad = (what: string) => new TradeError("BAD_CALL", `The route is not usable: ${what}.`);
  const functionName = /^(buyStock|sellStock)\(address,uint24,uint256,uint256,uint256\)$/.exec(call.signature)?.[1];
  if (functionName !== "buyStock" && functionName !== "sellStock") throw bad("unknown function");
  if (call.args.length !== 5) throw bad("wrong number of arguments");
  let stock: Address;
  try {
    stock = getAddress(call.args[0]!);
  } catch {
    throw bad("the token address is malformed");
  }
  if (!call.args.slice(1).every((a) => /^\d+$/.test(a))) throw bad("an amount is not a whole number");
  const fee = DEFAULT_FEE_TIERS.find((tier) => String(tier) === call.args[1]) as FeeTier | undefined;
  if (fee === undefined) throw bad("unknown fee tier");
  const [amountIn, minOut, deadline] = call.args.slice(2).map(BigInt) as [bigint, bigint, bigint];
  if (amountIn <= 0n || minOut <= 0n) throw bad("an amount is zero");
  return { functionName, args: [stock, fee, amountIn, minOut, deadline] };
}

function explain(err: unknown, hash: Hash | null = null): TradeError {
  if (err instanceof TradeError) return err;
  if (isRejection(err)) return new TradeError("REJECTED", "You declined it in your wallet. Nothing was sent.");
  if (err instanceof WaitForTransactionReceiptTimeoutError) {
    return new TradeError("PENDING", "The transaction was sent but is not in a block yet. Check it on the explorer before you try again.", hash);
  }
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name === "InsufficientOutput") return new TradeError("PRICE_MOVED", "The price moved past your slippage. Nothing was swapped. Try again with a new quote.", hash);
    if (name === "DeadlinePassed") return new TradeError("EXPIRED", "The quote ran out of time. Nothing was swapped. Try again with a new quote.", hash);
    if (revert) return new TradeError("REVERTED", `The swap would fail: ${name ?? revert.reason ?? "the contract refused it"}. Nothing was swapped.`, hash);
    if (/insufficient funds/i.test(err.message)) return new TradeError("NO_GAS", "This wallet does not have enough ETH on Robinhood Chain to pay for gas.", hash);
    return new TradeError("WALLET", err.shortMessage, hash);
  }
  const message = (err as { message?: unknown } | null)?.message;
  return new TradeError("WALLET", typeof message === "string" && message ? message : "The wallet returned an error.", hash);
}

/**
 * Approves exactly what the swap spends, if it is not approved already, then
 * swaps. Every check that can be made before the owner signs is made first.
 * Throws TradeError and nothing else.
 */
export async function executeRoute({ provider, account, call, onStep = () => {} }: RoutedTrade): Promise<TradeResult> {
  let sent: Hash | null = null;
  try {
    onStep({ at: "checking" });
    await switchToRobinhoodChain(provider);

    const router = robinhoodChain.kizuiRouter;
    const [stock, , amountIn, , deadline] = call.args;
    const [tokenIn, tokenOut] = call.functionName === "buyStock" ? [robinhoodChain.usdg, stock] : [stock, robinhoodChain.usdg];
    const client = reader(provider);
    const wallet = createWalletClient({ account, chain: robinhoodViemChain, transport: custom(provider as Parameters<typeof custom>[0]) });

    const allowance = () => client.readContract({ address: tokenIn, abi: erc20Abi, functionName: "allowance", args: [account, router] });
    const stillOpen = async () => {
      const { timestamp } = await client.getBlock();
      if (deadline < timestamp + MIN_SECONDS_LEFT) throw new TradeError("EXPIRED", "The quote ran out of time. Nothing was swapped. Try again with a new quote.");
    };
    /** Waits for a transaction to be in a block, and for it to be the one that was sent. */
    const settle = async (hash: Hash) => {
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
