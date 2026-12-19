import { createPublicClient, custom, defineChain, getAddress } from "viem";
import { erc20Abi } from "./abis.js";
import { robinhoodChain } from "./chain.js";

/** @import { Chain, PublicClient } from "viem" */

/**
 * One failed attempt against one RPC URL.
 * @typedef {object} RpcAttempt
 * @property {string} url
 * @property {string} error
 */

/** Every configured RPC URL failed. Names each URL and what it returned. */
export class RpcUnavailableError extends Error {
  /**
   * @param {string} method
   * @param {RpcAttempt[]} attempts
   */
  constructor(method, attempts) {
    super(
      `${method}: every RPC failed: ` + attempts.map((a) => `${a.url} -> ${a.error}`).join("; "),
    );
    this.name = "RpcUnavailableError";
    this.attempts = attempts;
  }
}

/** The RPC answered, with a JSON-RPC error. This is an answer, not an outage. */
export class RpcResponseError extends Error {
  /**
   * @param {string} rpcUrl
   * @param {number} code
   * @param {string} message
   * @param {unknown} data
   */
  constructor(rpcUrl, code, message, data) {
    super(message);
    this.name = "RpcResponseError";
    this.code = code;
    this.data = data;
    this.rpcUrl = rpcUrl;
  }
}

/**
 * @typedef {object} KizuiClientOptions
 * @property {string[]} [rpcUrls] Tried in order. Defaults to the chain's public RPC.
 * @property {number} [timeoutMs] Per-attempt timeout. Default 4000 ms.
 * @property {number} [rateLimitRetries] Bounded retries on HTTP 429 against the same URL before moving to the next one. Each retry is recorded in the final error. Default 2.
 * @property {number[]} [transientPausesMs] Pauses, in ms, between rounds over every URL while the RPCs are rate limiting or hit a stale state layer. Bounded: once they are used up the last error is thrown. Default PATIENT_PAUSES_MS, for long scans; pass something short where a person is waiting for the answer.
 */

/**
 * About a minute in all. A long scan would otherwise die on one burst of 429s.
 * @type {number[]}
 */
export const PATIENT_PAUSES_MS = [2_000, 5_000, 10_000, 20_000, 30_000];

/**
 * A view of the client for one operation. Its publicClient records every URL that answered a
 * request made through it.
 * @typedef {object} RpcSession
 * @property {PublicClient} publicClient
 * @property {() => string[]} answeredBy
 */

/**
 * @typedef {object} KizuiClient
 * @property {string[]} rpcUrls
 * @property {() => string | null} lastAnsweredBy The URL that answered the most recent request through this client.
 * @property {PublicClient} publicClient Shared viem public client for chain 4663.
 * @property {() => RpcSession} session Start an operation whose answering RPC URLs are tracked separately.
 * @property {(method:string, params:unknown[]) => Promise<{ result:unknown, rpcUrl:string }>} request One raw JSON-RPC request with fallback.
 */

/** @type {Chain} */
export const robinhoodViemChain = defineChain({
  id: robinhoodChain.chainId,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [robinhoodChain.rpcUrl] } },
  blockExplorers: { default: { name: "Blockscout", url: robinhoodChain.explorerUrl } },
});

const DEFAULT_TIMEOUT_MS = 4000;

/**
 * @param {unknown} err
 * @returns {string}
 */
function describe(err) {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") return "timeout";
    const cause = err.cause;
    return cause instanceof Error ? `${err.message} (${cause.message})` : err.message;
  }
  return String(err);
}

/**
 * The JSON-RPC error in a response's body; null when there is none.
 * @param {Response} res
 * @returns {Promise<{ code:number, message:string, data?:unknown } | null>}
 */
async function jsonRpcError(res) {
  const body = await res.json().catch(() => null);
  const { code, message, data } = body?.error ?? {};
  return typeof code === "number" && typeof message === "string" ? { code, message, data } : null;
}

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {KizuiClientOptions} [options]
 * @returns {KizuiClient}
 */
export function createKizuiClient(options = {}) {
  const rpcUrls = [...(options.rpcUrls ?? [robinhoodChain.rpcUrl])];
  if (rpcUrls.length === 0) throw new Error("createKizuiClient: at least one RPC URL is required");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rateLimitRetries = options.rateLimitRetries ?? 2;
  const transientPausesMs = options.transientPausesMs ?? PATIENT_PAUSES_MS;
  let last = null;
  let nextId = 1;

  async function request(method, params) {
    for (let i = 0; ; i++) {
      try {
        return await requestOnce(method, params);
      } catch (err) {
        const pause = transientPausesMs[i];
        if (pause === undefined) throw err;
        if (outageKind(err) !== "rate-limited" && !isStaleLayer(err)) throw err;
        await sleep(pause);
      }
    }
  }

  async function requestOnce(method, params) {
    const attempts = [];
    for (const url of rpcUrls) {
      for (let retry = 0; ; retry++) {
        let res;
        try {
          res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          attempts.push({ url, error: describe(err) });
          break;
        }
        if (res.status === 429 && retry < rateLimitRetries) {
          attempts.push({ url, error: `HTTP 429, retry ${retry + 1} of ${rateLimitRetries}` });
          await sleep(500 * 2 ** retry);
          continue;
        }
        if (!res.ok) {
          // Some providers send a JSON-RPC error, such as a block range they refuse, with a 400.
          const refusal = res.status === 400 ? await jsonRpcError(res) : null;
          if (refusal) throw new RpcResponseError(url, refusal.code, refusal.message, refusal.data);
          attempts.push({ url, error: `HTTP ${res.status}` });
          break;
        }
        let body;
        try {
          body = await res.json();
        } catch (err) {
          // The timeout also covers reading the body; a slow body is a timeout.
          const reason = describe(err);
          attempts.push({ url, error: reason === "timeout" ? "timeout" : `invalid JSON (${reason})` });
          break;
        }
        last = url;
        if (body.error) throw new RpcResponseError(url, body.error.code, body.error.message, body.error.data);
        if (!("result" in body)) {
          attempts.push({ url, error: "response has neither result nor error" });
          break;
        }
        return { result: body.result, rpcUrl: url };
      }
    }
    throw new RpcUnavailableError(method, attempts);
  }

  function makePublicClient(onAnswer) {
    return createPublicClient({
      chain: robinhoodViemChain,
      transport: custom(
        {
          async request({ method, params }) {
            const { result, rpcUrl } = await request(method, params ?? []);
            onAnswer?.(rpcUrl);
            return result;
          },
        },
        // The fallback above already decides retries; viem must not add its own.
        { retryCount: 0 },
      ),
    });
  }

  return {
    rpcUrls,
    lastAnsweredBy: () => last,
    publicClient: makePublicClient(),
    session() {
      const answered = new Set();
      const publicClient = makePublicClient((url) => answered.add(url));
      return { publicClient, answeredBy: () => [...answered] };
    },
    request,
  };
}

/**
 * How a request failed on every URL, judged by each URL's final attempt.
 * @typedef {"rate-limited" | "timeout" | "other"} OutageKind
 */

/**
 * Classifies an error that wraps RpcUnavailableError; null when it is not an outage.
 * @param {unknown} err
 * @returns {OutageKind | null}
 */
export function outageKind(err) {
  for (let e = err; e; e = e.cause) {
    if (!(e instanceof RpcUnavailableError)) continue;
    // A URL can be retried after a 429, so only its last attempt says how it ended.
    const final = new Map(e.attempts.map((a) => [a.url, a.error]));
    const limited = e.attempts.some((a) => a.error.startsWith("HTTP 429"));
    const transient = [...final.values()].every((x) => x === "timeout" || x.startsWith("HTTP 429"));
    if (!transient) return "other";
    return limited ? "rate-limited" : "timeout";
  }
  return null;
}

/**
 * The node flattened its state layers while the call was running. The block's
 * state is still served; the same call succeeds when repeated.
 * @param {unknown} err
 * @returns {boolean}
 */
function isStaleLayer(err) {
  for (let e = err; e; e = e.cause) {
    if (e instanceof RpcResponseError && /layer stale/i.test(e.message)) return true;
  }
  return false;
}

/** The RPC no longer keeps state for the block asked about. */
export class StateUnavailableError extends Error {
  /**
   * @param {bigint} blockNumber
   * @param {unknown} cause
   */
  constructor(blockNumber, cause) {
    super(`the RPC no longer serves state at block ${blockNumber}`, { cause });
    this.name = "StateUnavailableError";
  }
}

/**
 * True when an operation failed because no RPC could serve it, rather than because of a bug.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isRpcFailure(err) {
  for (let e = err; e; e = e.cause) {
    if (e instanceof RpcUnavailableError || e instanceof StateUnavailableError) return true;
  }
  return false;
}

/**
 * True when an RPC answered by refusing the request, rather than being out of reach.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isRpcRefusal(err) {
  for (let e = err; e; e = e.cause) {
    if (e instanceof RpcResponseError) return true;
  }
  return false;
}

/**
 * @param {unknown} err
 * @returns {boolean}
 */
function isPrunedState(err) {
  for (let e = err; e; e = e.cause) {
    if (e instanceof RpcResponseError && /historical state|missing trie node/i.test(e.message)) return true;
  }
  return false;
}

/** @typedef {{ status:"success", result:unknown } | { status:"failure", error:Error }} CallResult */

/**
 * Deployless multicall (Multicall3 bytecode in eth_call, so no deployed
 * address is needed), a few chunks in flight at a time.
 *
 * On this RPC an oversized multicall does not error: every call in it comes
 * back as failed, which would read as "no ERC-8056 tokens here". So each
 * chunk carries a sentinel call that must succeed (USDG.decimals()). A chunk
 * whose sentinel fails, or that errors, is split in half and retried; a
 * single call that still cannot be checked throws instead of being dropped.
 * Splitting cannot help when the RPC is rate limiting, which the client has
 * already waited out, or has discarded the block's state. Both throw at once.
 * @param {PublicClient} pc
 * @param {unknown[]} contracts
 * @param {bigint} blockNumber
 * @param {number} chunk
 * @param {number} concurrency
 * @returns {Promise<CallResult[]>}
 */
export async function multicallChunks(pc, contracts, blockNumber, chunk, concurrency) {
  const sentinel = { address: getAddress(robinhoodChain.usdg), abi: erc20Abi, functionName: "decimals" };
  const out = new Array(contracts.length);
  const queue = [];
  for (let i = 0; i < contracts.length; i += chunk) queue.push([i, Math.min(i + chunk, contracts.length)]);

  async function worker() {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [from, to] = job;
      let res = null;
      let failure = null;
      try {
        const r = await pc.multicall({
          contracts: [...contracts.slice(from, to), sentinel],
          allowFailure: true,
          blockNumber,
          deployless: true,
          batchSize: 0,
        });
        // With allowFailure an outage is reported on every call, not thrown.
        const check = r[r.length - 1];
        if (check.status === "failure") throw check.error;
        res = r;
      } catch (err) {
        failure = err;
      }
      if (res) {
        for (let k = from; k < to; k++) out[k] = res[k - from];
        continue;
      }
      if (isPrunedState(failure)) {
        queue.length = 0;
        throw new StateUnavailableError(blockNumber, failure);
      }
      if (outageKind(failure) === "rate-limited") {
        queue.length = 0;
        throw failure;
      }
      if (to - from <= 1) {
        throw new Error(`multicall: call ${from} could not be checked at block ${blockNumber}`, { cause: failure });
      }
      const mid = from + Math.floor((to - from) / 2);
      queue.push([from, mid], [mid, to]);
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return out;
}
