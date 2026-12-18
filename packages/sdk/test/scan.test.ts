import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, getAddress, numberToHex, type Address } from "viem";
import { erc8056Abi, uniswapV3FactoryAbi } from "../src/abis.js";
import { robinhoodChain } from "../src/chain.js";
import { createKizuiClient, isRpcRefusal, multicallChunks, PATIENT_PAUSES_MS, StateUnavailableError } from "../src/client.js";
import { poolCreatedLogs } from "../src/discovery.js";

const QUOTE = getAddress(robinhoodChain.usdg);
const URL = "https://rpc.test";

type Rpc = { method: string; params: unknown[] };
type Reply = ({ result: unknown } | { error: { code: number; message: string } }) & { status?: number } | "429" | "timeout";

/** Replaces fetch with a scripted RPC; no network. */
function stubRpc(reply: (req: Rpc, n: number) => Reply): Rpc[] {
  const seen: Rpc[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body) as Rpc;
    seen.push(req);
    const r = reply(req, seen.length);
    if (r === "timeout") throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    if (r === "429") return new Response("", { status: 429 });
    const { status = 200, ...body } = r;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }), { status });
  });
  return seen;
}

const range = (req: Rpc) => {
  const p = req.params[0] as { fromBlock: string; toBlock: string };
  return [BigInt(p.fromBlock), BigInt(p.toBlock)] as const;
};

/** One PoolCreated log per pool, placed at `block`. */
function poolLog(block: bigint, pool: Address) {
  const event = uniswapV3FactoryAbi[1];
  const topics = encodeEventTopics({ abi: [event], eventName: "PoolCreated", args: { token0: QUOTE, token1: pool, fee: 500 } });
  return {
    address: robinhoodChain.v3Factory,
    topics,
    data: encodeAbiParameters([{ type: "int24" }, { type: "address" }], [10, pool]),
    blockNumber: numberToHex(block),
    blockHash: numberToHex(block, { size: 32 }),
    transactionHash: numberToHex(block, { size: 32 }),
    transactionIndex: "0x0",
    logIndex: "0x0",
    removed: false,
  };
}

const HEAD = 99_999n;
const POOLS = [5n, 30_000n, 49_999n, 50_000n, 99_999n].map((block, i) => ({
  block,
  pool: getAddress(numberToHex(BigInt(i + 1), { size: 20 })),
}));
const logsIn = (from: bigint, to: bigint) => POOLS.filter((p) => p.block >= from && p.block <= to).map((p) => poolLog(p.block, p.pool));

const scan = () => poolCreatedLogs(createKizuiClient({ rpcUrls: [URL] }).publicClient, "token0", QUOTE, 0n, HEAD, 100_000n);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("poolCreatedLogs", () => {
  it("narrows a refused range and still returns every pool exactly once", async () => {
    stubRpc((req) => {
      const [from, to] = range(req);
      if (to - from >= 30_000n) return { error: { code: -32000, message: "logs matched by query exceeds limit of 10000" } };
      return { result: logsIn(from, to) };
    });
    const found = await scan();
    expect(found.map((p) => p.address)).toEqual(POOLS.map((p) => p.pool));
  });

  it("narrows a range that is refused with HTTP 400", async () => {
    stubRpc((req) => {
      const [from, to] = range(req);
      if (to - from < 10_000n) return { result: logsIn(from, to) };
      return { status: 400, error: { code: -32600, message: "You can make eth_getLogs requests with up to a 10000 block range." } };
    });
    expect((await scan()).map((p) => p.address)).toEqual(POOLS.map((p) => p.pool));
  });

  it("reports why the RPC refused when no useful range is accepted", async () => {
    stubRpc(() => ({ status: 400, error: { code: -32600, message: "Under the Free tier plan, up to a 10 block range." } }));
    const err = await scan().catch((e: unknown) => e);
    expect(String(err)).toMatch(/Free tier plan/);
    expect(isRpcRefusal(err)).toBe(true);
  });

  it("survives 429s that end in a timeout", async () => {
    stubRpc((req, n) => (n <= 2 ? "429" : n === 3 ? "timeout" : { result: logsIn(...range(req)) }));
    const done = scan();
    await vi.runAllTimersAsync();
    expect((await done).length).toBe(POOLS.length);
  });

  it("gives up after a bounded number of pauses when 429s never stop", async () => {
    const seen = stubRpc(() => "429");
    const done = scan();
    const failed = expect(done).rejects.toSatisfy((e) => /HTTP 429/.test(String(e)) && !isRpcRefusal(e));
    await vi.runAllTimersAsync();
    await failed;
    // Three attempts per request: the first plus two client-level retries.
    expect(seen.length).toBe(3 * (PATIENT_PAUSES_MS.length + 1));
  });

  it("is only as patient as the client was told to be", async () => {
    const seen = stubRpc(() => "429");
    const pc = createKizuiClient({ rpcUrls: [URL], transientPausesMs: [1_000] }).publicClient;
    const failed = expect(pc.getBlockNumber({ cacheTime: 0 })).rejects.toThrow(/HTTP 429/);
    await vi.runAllTimersAsync();
    await failed;
    expect(seen.length).toBe(3 * 2);
  });
});

describe("multicallChunks", () => {
  const calls = Array.from({ length: 64 }, (_, i) => ({
    address: getAddress(numberToHex(BigInt(i + 1), { size: 20 })),
    abi: erc8056Abi,
    functionName: "uiMultiplier" as const,
  }));

  it("throws at once, without splitting, when the block's state is gone", async () => {
    const seen = stubRpc(() => ({ error: { code: -32000, message: "historical state 059d is not available" } }));
    const pc = createKizuiClient({ rpcUrls: [URL] }).publicClient;
    await expect(multicallChunks(pc, calls, 123n, 16, 1)).rejects.toBeInstanceOf(StateUnavailableError);
    expect(seen.length).toBe(1);
  });

  it("repeats the same chunk when the node reports a stale layer", async () => {
    const stale = { error: { code: -32000, message: "getStateObject error: layer stale\nmissing trie node 7960" } };
    const gone = { error: { code: -32000, message: "historical state 059d is not available" } };
    const seen = stubRpc((_req, n) => (n === 1 ? stale : gone));
    const pc = createKizuiClient({ rpcUrls: [URL] }).publicClient;
    const failed = expect(multicallChunks(pc, calls, 123n, 64, 1)).rejects.toBeInstanceOf(StateUnavailableError);
    await vi.runAllTimersAsync();
    await failed;
    expect(seen.length).toBe(2);
    expect(seen[1]!.params).toEqual(seen[0]!.params);
  });

  it("does not split a chunk because of rate limiting", async () => {
    const seen = stubRpc(() => "429");
    const pc = createKizuiClient({ rpcUrls: [URL] }).publicClient;
    const failed = expect(multicallChunks(pc, calls, 123n, 64, 1)).rejects.toThrow(/HTTP 429/);
    await vi.runAllTimersAsync();
    await failed;
    expect(seen.length).toBe(3 * (PATIENT_PAUSES_MS.length + 1));
  });
});
