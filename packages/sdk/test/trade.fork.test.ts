import { createPublicClient, createTestClient, createWalletClient, custom, http, parseEther, type Address } from "viem";
import { beforeAll, describe, expect, it } from "vitest";
import { erc20Abi } from "../src/abis.js";
import { robinhoodChain } from "../src/chain.js";
import { robinhoodViemChain } from "../src/client.js";
import { executeRoute, readHolding, type TradeStep, type WalletProvider } from "../src/trade.js";
import type { RouterCall } from "../src/quote.js";
import type { FeeTier } from "../src/types.js";

declare const process: { env: Record<string, string | undefined> };

/**
 * Real swaps through the deployed KizuiRouter, on a local copy of the chain.
 * Skipped unless KIZUI_FORK_RPC is the URL of a running fork:
 *   anvil --fork-url <a Robinhood Chain RPC>
 *   KIZUI_FORK_RPC=http://127.0.0.1:8545
 * KIZUI_FORK_STOCK, KIZUI_FORK_FEE and KIZUI_FORK_POOL name a live USDG pool.
 */
const { KIZUI_FORK_RPC: url, KIZUI_FORK_STOCK, KIZUI_FORK_FEE, KIZUI_FORK_POOL } = process.env;
const stock = KIZUI_FORK_STOCK as Address;
const fee = Number(KIZUI_FORK_FEE) as FeeTier;
/** A new owner each time, so that a fork can be used again. */
const account = `0x${"0".repeat(28)}${Date.now().toString(16).padStart(12, "0")}` as Address;
const { usdg, kizuiRouter } = robinhoodChain;
const SIZE = 100_000_000n;

describe.skipIf(!url)("executeRoute on a fork", () => {
  const transport = http(url);
  const chain = robinhoodViemChain;
  const pub = createPublicClient({ chain, transport });
  const test = createTestClient({ chain, transport, mode: "anvil" });
  const asked: string[] = [];
  let decline: string | null = null;
  const provider: WalletProvider = {
    async request(args) {
      asked.push(args.method);
      if (args.method === decline) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      return pub.request(args as never);
    },
  };
  const allowance = (token: Address) => pub.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [account, kizuiRouter] });
  const call = async (side: "buyStock" | "sellStock", amountIn: bigint, minOut = 1n, seconds = 300n): Promise<RouterCall> => ({
    functionName: side,
    args: [stock, fee, amountIn, minOut, (await pub.getBlock()).timestamp + seconds],
  });

  beforeAll(async () => {
    const pool = KIZUI_FORK_POOL as Address;
    await test.impersonateAccount({ address: pool });
    await test.impersonateAccount({ address: account });
    await test.setBalance({ address: pool, value: parseEther("1") });
    await test.setBalance({ address: account, value: parseEther("1") });
    const transferAbi = [{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ name: "", type: "bool" }] }] as const;
    const hash = await createWalletClient({ account: pool, chain, transport: custom(provider as never) }).writeContract({
      address: usdg, abi: transferAbi, functionName: "transfer", args: [account, 3n * SIZE],
    });
    await pub.waitForTransactionReceipt({ hash });
  }, 120_000);

  it("approves exactly the amount, buys, and leaves no approval behind", { timeout: 120_000 }, async () => {
    const before = await readHolding(provider, account, usdg);
    const steps: TradeStep["at"][] = [];
    const result = await executeRoute({ provider, account, call: await call("buyStock", SIZE), onStep: (s) => steps.push(s.at) });
    expect(steps).toEqual(["checking", "approve", "approving", "confirm", "swapping"]);
    expect((await readHolding(provider, account, usdg)).raw).toBe(before.raw - SIZE);
    expect(result.amountOutRaw > 0n).toBe(true);
    expect((await readHolding(provider, account, stock)).raw).toBe(result.amountOutRaw);
    expect(await allowance(usdg)).toBe(0n);
  });

  it("sells what was bought", { timeout: 120_000 }, async () => {
    const held = (await readHolding(provider, account, stock)).raw;
    const before = (await readHolding(provider, account, usdg)).raw;
    const { amountOutRaw } = await executeRoute({ provider, account, call: await call("sellStock", held) });
    expect((await readHolding(provider, account, stock)).raw).toBe(0n);
    expect((await readHolding(provider, account, usdg)).raw).toBe(before + amountOutRaw);
    expect(await allowance(stock)).toBe(0n);
  });

  const unsent = async (trade: Promise<unknown>, code: string) => {
    const before = (await readHolding(provider, account, usdg)).raw;
    await expect(trade).rejects.toMatchObject({ code });
    expect((await readHolding(provider, account, usdg)).raw).toBe(before);
  };

  it("sends nothing when the balance is short or the quote is old", { timeout: 120_000 }, async () => {
    asked.length = 0;
    await unsent(executeRoute({ provider, account, call: await call("buyStock", 1_000n * SIZE) }), "LOW_BALANCE");
    await unsent(executeRoute({ provider, account, call: await call("buyStock", SIZE, 1n, 5n) }), "EXPIRED");
    expect(asked).not.toContain("eth_sendTransaction");
  });

  it("sends nothing when the owner declines", { timeout: 120_000 }, async () => {
    decline = "eth_sendTransaction";
    await unsent(executeRoute({ provider, account, call: await call("buyStock", SIZE) }), "REJECTED");
    decline = null;
  });

  it("never offers a swap that would miss its minimum", { timeout: 120_000 }, async () => {
    const steps: TradeStep["at"][] = [];
    await unsent(executeRoute({ provider, account, call: await call("buyStock", SIZE, 10n ** 30n), onStep: (s) => steps.push(s.at) }), "PRICE_MOVED");
    expect(steps).not.toContain("confirm");
  });

  it("says so when there is no ETH for gas", { timeout: 120_000 }, async () => {
    await test.setBalance({ address: account, value: 0n });
    await unsent(executeRoute({ provider, account, call: await call("buyStock", SIZE) }), "NO_GAS");
  });
});
