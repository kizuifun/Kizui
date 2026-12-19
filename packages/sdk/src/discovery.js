import { getAddress } from "viem";
import { erc20Abi, erc8056Abi, uniswapV3FactoryAbi, uniswapV3PoolAbi } from "./abis.js";
import { robinhoodChain } from "./chain.js";
import { multicallChunks, outageKind } from "./client.js";
import { E18, poolPriceE18 } from "./normalize.js";

/**
 * @import { Address, PublicClient } from "viem"
 * @import { CallResult, KizuiClient } from "./client.js"
 * @import { DiscoveredStock, DiscoveryResult, FeeTier, KnownPool, NetworkStatus, QuoteAsset, StockPool, TokenMeta, UsdgWethPool, ValuedPool } from "./types.js"
 */

/** @type {FeeTier[]} */
export const DEFAULT_FEE_TIERS = [100, 500, 3000, 10000];
/** 5000 USD, 1e6. */
export const DEFAULT_MIN_LIQUIDITY_USD_E6 = 5_000n * 1_000_000n;

/**
 * @typedef {object} DiscoverOptions
 * @property {number} ttlMs How long a discovered set may be reused, in ms. The caller decides; 0 disables reuse.
 * @property {{ pools:KnownPool[], scannedTo:bigint }} [since] Result of an earlier run. Only blocks after scannedTo are searched for new pools, which takes seconds instead of minutes. Such a run is never cached.
 * @property {bigint} [minLiquidityUsdE6] Pools valued below this are dropped. 1e6 USD. Default 5000 USD.
 * @property {FeeTier[]} [feeTiers]
 * @property {bigint} [logWindowBlocks] Largest eth_getLogs block range to ask for. Default 10,000,000, the public RPC's limit.
 * @property {number} [multicallChunk] Calls per multicall eth_call. Default 500: on the public RPC about 800 cold calls is where a multicall starts failing as a whole.
 * @property {number} [multicallConcurrency] Multicall eth_calls in flight at once. Default 2.
 */

const POOL_CREATED = uniswapV3FactoryAbi[1];
const MIN_LOG_WINDOW = 1_000n;
/**
 * Candidate tokens checked per block number. The public RPC drops state between
 * 6,000 and 9,000 blocks (10 to 15 minutes) behind the head; a scan can outlive that.
 */
const CANDIDATES_PER_BLOCK = 25_000;
/**
 * The scan stops this far behind the head. The RPC is many nodes, and one that
 * is a little behind answers an eth_getLogs for the newest blocks with nothing.
 */
const SCAN_LAG_BLOCKS = 100n;

/**
 * A discovery result plus the block the factory has been searched up to.
 * @typedef {object} ScannedDiscovery
 * @property {bigint} blockNumber
 * @property {string[]} rpcUrls Every RPC URL that answered a read behind this result.
 * @property {bigint} minLiquidityUsdE6
 * @property {TokenMeta} usdg
 * @property {TokenMeta} weth
 * @property {UsdgWethPool[]} usdgWethPools Deepest first.
 * @property {DiscoveredStock[]} stocks
 * @property {ValuedPool[]} pools Every pool of an ERC-8056 token, including the ones below the floor.
 * @property {{ erc8056Tokens:number, droppedNoMetadata:number, poolsBelowFloorOrDead:number, poolsUnpriced:number }} stats What was looked at and why things were dropped.
 * @property {bigint} scannedTo
 */

/**
 * @typedef {object} PoolRecord
 * @property {Address} address
 * @property {Address} token0
 * @property {Address} token1
 * @property {FeeTier} fee
 */

/**
 * @typedef {object} CacheEntry
 * @property {number} expiresAt
 * @property {Promise<ScannedDiscovery>} promise
 */
const cache = new Map();

/** Forget every cached discovery result. */
export function clearDiscoveryCache() {
  cache.clear();
}

/**
 * Finds tradable ERC-8056 stock tokens and their live USDG and WETH pools on
 * Uniswap V3. Nothing is hardcoded except the chain infrastructure in chain.js.
 *
 * Without `since` this searches the factory's whole history, which takes
 * minutes. Keep `pools` and `scannedTo` and pass them back as `since`.
 * @param {KizuiClient} client
 * @param {DiscoverOptions} options
 * @returns {Promise<ScannedDiscovery>}
 */
export function discoverStocks(client, options) {
  if (!Number.isFinite(options.ttlMs) || options.ttlMs < 0) {
    return Promise.reject(new RangeError("discoverStocks: ttlMs must be a non-negative number"));
  }
  if (options.since) return runDiscovery(client, options);

  const key = [
    client.rpcUrls.join(","),
    options.minLiquidityUsdE6 ?? DEFAULT_MIN_LIQUIDITY_USD_E6,
    (options.feeTiers ?? DEFAULT_FEE_TIERS).join(","),
  ].join("|");
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.promise;

  const promise = runDiscovery(client, options);
  if (options.ttlMs > 0) {
    cache.set(key, { expiresAt: now + options.ttlMs, promise });
    promise.catch(() => cache.delete(key));
  }
  return promise;
}

/**
 * @param {KizuiClient} client
 * @param {DiscoverOptions} options
 * @returns {Promise<ScannedDiscovery>}
 */
async function runDiscovery(client, options) {
  const known = options.since?.pools ?? [];
  const scan = await scanForStockPools(client, options, options.since ? options.since.scannedTo + 1n : 0n);
  const byAddress = new Map([...known, ...scan.pools].map((p) => [p.address, p]));
  const result = await readStocks(client, [...byAddress.values()], options);
  return {
    ...result,
    rpcUrls: [...new Set([...scan.rpcUrls, ...result.rpcUrls])],
    scannedTo: scan.scannedTo,
  };
}

/**
 * Searches the factory from `fromBlock` for pools that pair an ERC-8056 token with USDG or WETH.
 * @param {KizuiClient} client
 * @param {DiscoverOptions} options
 * @param {bigint} fromBlock
 * @returns {Promise<{ pools:KnownPool[], scannedTo:bigint, rpcUrls:string[] }>}
 */
async function scanForStockPools(client, options, fromBlock) {
  const session = client.session();
  const pc = session.publicClient;
  const usdg = getAddress(robinhoodChain.usdg);
  const weth = getAddress(robinhoodChain.weth);
  const latestBlock = () => pc.getBlockNumber({ cacheTime: 0 });
  const scannedTo = (await latestBlock()) - SCAN_LAG_BLOCKS;
  if (scannedTo < fromBlock) return { pools: [], scannedTo: fromBlock - 1n, rpcUrls: session.answeredBy() };

  // 1. Every factory pool that pairs USDG or WETH with something, in the fee tiers asked for.
  const tiers = new Set(options.feeTiers ?? DEFAULT_FEE_TIERS);
  const byToken = new Map();
  for (const quoteToken of [usdg, weth]) {
    for (const side of ["token0", "token1"]) {
      const found = await poolCreatedLogs(pc, side, quoteToken, fromBlock, scannedTo, options.logWindowBlocks ?? 10_000_000n);
      for (const p of found) {
        const stockToken = side === "token0" ? p.token1 : p.token0;
        // The USDG/WETH pools themselves are looked up on the factory when needed.
        if (!tiers.has(p.fee) || stockToken === usdg || stockToken === weth) continue;
        const list = byToken.get(stockToken) ?? [];
        list.push({ address: p.address, stockToken, quoteToken, fee: p.fee });
        byToken.set(stockToken, list);
      }
    }
  }

  // 2. Keep tokens that implement ERC-8056 uiMultiplier() with a non-zero value.
  const candidates = [...byToken.keys()];
  const pools = [];
  for (let i = 0; i < candidates.length; i += CANDIDATES_PER_BLOCK) {
    const tokens = candidates.slice(i, i + CANDIDATES_PER_BLOCK);
    const ui = await multicallChunks(
      pc,
      tokens.map((address) => ({ address, abi: erc8056Abi, functionName: "uiMultiplier" })),
      await latestBlock(),
      options.multicallChunk ?? 500,
      options.multicallConcurrency ?? 2,
    );
    tokens.forEach((t, k) => {
      if (isPositive(ui[k])) pools.push(...byToken.get(t));
    });
  }
  return { pools, scannedTo, rpcUrls: session.answeredBy() };
}

/**
 * @param {CallResult} r
 * @returns {boolean}
 */
const isPositive = (r) => r.status === "success" && typeof r.result === "bigint" && r.result > 0n;

/**
 * @param {bigint} a
 * @param {bigint} b
 * @returns {number}
 */
const byBigint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {Address} address */
const metaCalls = (address) => [
  { address, abi: erc20Abi, functionName: "symbol" },
  { address, abi: erc20Abi, functionName: "name" },
  { address, abi: erc20Abi, functionName: "decimals" },
];

/**
 * null when any of symbol, name or decimals could not be read.
 * @param {Address} address
 * @param {CallResult[]} results
 * @returns {TokenMeta | null}
 */
function toMeta(address, results) {
  const [s, n, d] = results;
  if (s?.status !== "success" || n?.status !== "success" || d?.status !== "success") return null;
  return { address, symbol: String(s.result), name: String(n.result), decimals: Number(d.result) };
}

/**
 * The live USDG/WETH pools, deepest first by USDG held, and ETH/USD from the deepest.
 * @param {PublicClient} pc
 * @param {bigint} blockNumber
 * @returns {Promise<{ usdg:TokenMeta, weth:TokenMeta, pools:UsdgWethPool[], ethUsdE18:bigint | null }>}
 */
async function readUsdgWeth(pc, blockNumber) {
  const usdgAddr = getAddress(robinhoodChain.usdg);
  const wethAddr = getAddress(robinhoodChain.weth);
  const head = await multicallChunks(
    pc,
    [
      ...metaCalls(usdgAddr),
      ...metaCalls(wethAddr),
      ...DEFAULT_FEE_TIERS.map((fee) => ({
        address: getAddress(robinhoodChain.v3Factory),
        abi: uniswapV3FactoryAbi,
        functionName: "getPool",
        args: [usdgAddr, wethAddr, fee],
      })),
    ],
    blockNumber,
    500,
    1,
  );
  const usdg = toMeta(usdgAddr, head.slice(0, 3));
  const weth = toMeta(wethAddr, head.slice(3, 6));
  if (!usdg || !weth) throw new Error("could not read USDG or WETH metadata");

  const found = DEFAULT_FEE_TIERS.flatMap((fee, i) => {
    const r = head[6 + i];
    return r.status === "success" && BigInt(r.result) !== 0n ? [{ fee, address: getAddress(r.result) }] : [];
  });
  const state = await multicallChunks(
    pc,
    found.flatMap((p) => [
      { address: p.address, abi: uniswapV3PoolAbi, functionName: "slot0" },
      { address: p.address, abi: uniswapV3PoolAbi, functionName: "liquidity" },
      { address: usdgAddr, abi: erc20Abi, functionName: "balanceOf", args: [p.address] },
    ]),
    blockNumber,
    500,
    1,
  );
  const live = [];
  found.forEach((p, i) => {
    const [slot0, liquidity, balance] = [state[3 * i], state[3 * i + 1], state[3 * i + 2]];
    if (slot0.status !== "success" || liquidity.status !== "success" || balance.status !== "success") return;
    const sqrtPriceX96 = slot0.result[0];
    if (sqrtPriceX96 === 0n || liquidity.result === 0n) return;
    live.push({ ...p, sqrtPriceX96, liquidity: liquidity.result, usdgBalanceRaw: balance.result });
  });
  live.sort((a, b) => byBigint(b.usdgBalanceRaw, a.usdgBalanceRaw));
  const ethUsdE18 = live[0]
    ? poolPriceE18({
        sqrtPriceX96: live[0].sqrtPriceX96,
        baseIsToken0: BigInt(wethAddr) < BigInt(usdgAddr),
        baseDecimals: weth.decimals,
        quoteDecimals: usdg.decimals,
      })
    : null;
  return {
    usdg,
    weth,
    pools: live.map(({ address, fee, liquidity, usdgBalanceRaw }) => ({ address, fee, liquidity, usdgBalanceRaw })),
    ethUsdE18,
  };
}

/**
 * Block, gas price and ETH/USD, without touching any stock.
 * @param {KizuiClient} client
 * @returns {Promise<NetworkStatus>}
 */
export async function readNetworkStatus(client) {
  const session = client.session();
  const pc = session.publicClient;
  const blockNumber = await pc.getBlockNumber({ cacheTime: 0 });
  const gasPriceWei = await pc.getGasPrice();
  const { ethUsdE18 } = await readUsdgWeth(pc, blockNumber);
  if (ethUsdE18 === null) throw new Error("readNetworkStatus: no live USDG/WETH pool to price ETH");
  return { blockNumber, gasPriceWei, ethUsdE18, rpcUrls: session.answeredBy() };
}

/**
 * Reads the live state of known pools at one block and returns the stocks that
 * can be traded now. Seconds, not minutes: nothing is searched for.
 * @param {KizuiClient} client
 * @param {KnownPool[]} known
 * @param {Pick<DiscoverOptions, "minLiquidityUsdE6" | "multicallChunk" | "multicallConcurrency">} [options]
 * @returns {Promise<DiscoveryResult>}
 */
export async function readStocks(
  client,
  known,
  options = {},
) {
  const minLiquidityUsdE6 = options.minLiquidityUsdE6 ?? DEFAULT_MIN_LIQUIDITY_USD_E6;
  const session = client.session();
  const pc = session.publicClient;
  const blockNumber = await pc.getBlockNumber({ cacheTime: 0 });
  const { usdg, weth, pools: usdgWethPools, ethUsdE18 } = await readUsdgWeth(pc, blockNumber);

  const byToken = new Map();
  for (const p of known) {
    const list = byToken.get(p.stockToken) ?? [];
    list.push(p);
    byToken.set(p.stockToken, list);
  }
  const tokens = [...byToken.keys()];
  const pools = [...byToken.values()].flat();

  // 3. The ERC-8056 check and metadata of every token, and the state of every pool.
  const TOKEN_CALLS = 4;
  const POOL_CALLS = 4;
  const results = await multicallChunks(
    pc,
    [
      ...tokens.flatMap((address) => [{ address, abi: erc8056Abi, functionName: "uiMultiplier" }, ...metaCalls(address)]),
      ...pools.flatMap((p) => [
        { address: p.address, abi: uniswapV3PoolAbi, functionName: "slot0" },
        { address: p.address, abi: uniswapV3PoolAbi, functionName: "liquidity" },
        { address: p.stockToken, abi: erc20Abi, functionName: "balanceOf", args: [p.address] },
        { address: p.quoteToken, abi: erc20Abi, functionName: "balanceOf", args: [p.address] },
      ]),
    ],
    blockNumber,
    options.multicallChunk ?? 500,
    options.multicallConcurrency ?? 2,
  );
  const meta = new Map();
  let erc8056Tokens = 0;
  tokens.forEach((address, i) => {
    const r = results.slice(TOKEN_CALLS * i, TOKEN_CALLS * (i + 1));
    if (!isPositive(r[0])) return;
    erc8056Tokens++;
    const m = toMeta(address, r.slice(1));
    if (m) meta.set(address, m);
  });
  const state = new Map();
  pools.forEach((p, i) => {
    const start = TOKEN_CALLS * tokens.length + POOL_CALLS * i;
    const r = results.slice(start, start + POOL_CALLS).map((x) => (x.status === "success" ? x.result : null));
    if (r.some((x) => x === null)) return;
    const sqrtPriceX96 = r[0][0];
    if (sqrtPriceX96 === 0n || r[1] === 0n) return;
    state.set(p.address, { sqrtPriceX96, liquidity: r[1], stockBal: r[2], quoteBal: r[3] });
  });

  // 4. Value each pool in USD and keep the live ones above the floor.
  //    First pass: each live pool's quote reserve in USD and its spot price in USD.
  //    Second pass: value stock balances at the stock's reference price, the spot
  //    of its pool with the largest quote reserve, never at a pool's own spot.
  let belowFloorOrDead = 0;
  let unpriced = 0;
  const stocks = [];
  const valued = new Map();
  for (const [token, stock] of meta) {
    const priced = [];
    for (const p of byToken.get(token)) {
      const s = state.get(p.address);
      if (!s) {
        belowFloorOrDead++;
        continue;
      }
      const quoteAsset = p.quoteToken === usdg.address ? "USDG" : "WETH";
      const quoteMeta = quoteAsset === "USDG" ? usdg : weth;
      const quoteUsdE18 = quoteAsset === "USDG" ? E18 : ethUsdE18;
      if (quoteUsdE18 === null) {
        unpriced++;
        continue;
      }
      const spotInQuoteE18 = poolPriceE18({
        sqrtPriceX96: s.sqrtPriceX96,
        baseIsToken0: BigInt(token) < BigInt(p.quoteToken),
        baseDecimals: stock.decimals,
        quoteDecimals: quoteMeta.decimals,
      });
      priced.push({
        p,
        quoteAsset,
        liquidity: s.liquidity,
        stockBal: s.stockBal,
        quoteReserveUsdE6: toUsdE6(s.quoteBal, quoteMeta.decimals, quoteUsdE18),
        spotUsdE18: (spotInQuoteE18 * quoteUsdE18) / E18,
      });
    }
    if (priced.length === 0) continue;
    const reference = priced.reduce((a, b) => (b.quoteReserveUsdE6 > a.quoteReserveUsdE6 ? b : a));

    const live = [];
    for (const x of priced) {
      const liquidityUsdE6 = x.quoteReserveUsdE6 + toUsdE6(x.stockBal, stock.decimals, reference.spotUsdE18);
      valued.set(x.p.address, liquidityUsdE6);
      if (liquidityUsdE6 < minLiquidityUsdE6) {
        belowFloorOrDead++;
        continue;
      }
      live.push({
        address: x.p.address,
        quoteAsset: x.quoteAsset,
        quoteToken: x.p.quoteToken,
        fee: x.p.fee,
        liquidity: x.liquidity,
        quoteReserveUsdE6: x.quoteReserveUsdE6,
        liquidityUsdE6,
      });
    }
    if (live.length === 0) continue;
    live.sort((a, b) => byBigint(b.liquidityUsdE6, a.liquidityUsdE6));
    stocks.push({ ...stock, pools: live });
  }
  const total = (s) => s.pools.reduce((acc, p) => acc + p.liquidityUsdE6, 0n);
  stocks.sort((a, b) => byBigint(total(b), total(a)));

  return {
    blockNumber,
    rpcUrls: session.answeredBy(),
    minLiquidityUsdE6,
    usdg,
    weth,
    usdgWethPools,
    stocks,
    pools: pools.map((p) => ({ ...p, liquidityUsdE6: valued.get(p.address) ?? null })),
    stats: {
      erc8056Tokens,
      droppedNoMetadata: erc8056Tokens - meta.size,
      poolsBelowFloorOrDead: belowFloorOrDead,
      poolsUnpriced: unpriced,
    },
  };
}

/**
 * USD value, 1e6, of `amountRaw` of a token worth `unitUsdE18` per whole token. Rounds down.
 * @param {bigint} amountRaw
 * @param {number} decimals
 * @param {bigint} unitUsdE18
 * @returns {bigint}
 */
function toUsdE6(amountRaw, decimals, unitUsdE18) {
  return (amountRaw * unitUsdE18) / (10n ** BigInt(decimals) * 10n ** 12n);
}

/**
 * PoolCreated logs with `quote` as `side`, walked in windows. A window the RPC
 * refuses (too many results, too slow) is halved until it is accepted, and the
 * window grows back after each one that is accepted. Exported for tests.
 * @param {PublicClient} pc
 * @param {"token0" | "token1"} side
 * @param {Address} quote
 * @param {bigint} start
 * @param {bigint} head
 * @param {bigint} window
 * @returns {Promise<PoolRecord[]>}
 */
export async function poolCreatedLogs(pc, side, quote, start, head, window) {
  const out = [];
  let size = window;
  for (let from = start; from <= head; ) {
    const to = from + size - 1n > head ? head : from + size - 1n;
    try {
      const logs = await pc.getLogs({
        address: getAddress(robinhoodChain.v3Factory),
        event: POOL_CREATED,
        args: side === "token0" ? { token0: quote } : { token1: quote },
        fromBlock: from,
        toBlock: to,
        strict: true,
      });
      for (const l of logs) {
        out.push({
          address: getAddress(l.args.pool),
          token0: getAddress(l.args.token0),
          token1: getAddress(l.args.token1),
          fee: Number(l.args.fee),
        });
      }
      from = to + 1n;
      size = size * 2n > window ? window : size * 2n;
    } catch (err) {
      if (!isSplittable(err) || to - from < MIN_LOG_WINDOW) throw err;
      size = (to - from + 1n) / 2n;
    }
  }
  return out;
}

/**
 * @param {unknown} err
 * @returns {boolean}
 */
function isSplittable(err) {
  const text = err instanceof Error ? `${err.message} ${String(err.details ?? "")}` : String(err);
  if (/exceeds limit|too many|query returned more than|response size|block range/i.test(text)) return true;
  // Every URL timed out: a narrower range may answer in time.
  return outageKind(err) === "timeout";
}
