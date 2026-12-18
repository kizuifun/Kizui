import { createPublicClient, custom, defineChain, getAddress, type Chain, type PublicClient } from "viem";
import { erc20Abi } from "./abis.js";
import { robinhoodChain } from "./chain.js";

/** One failed attempt against one RPC URL. */
export interface RpcAttempt {
  readonly url: string;
  readonly error: string;
}

/** Every configured RPC URL failed. Names each URL and what it returned. */
export class RpcUnavailableError extends Error {
  readonly attempts: readonly RpcAttempt[];

  constructor(method: string, attempts: readonly RpcAttempt[]) {
    super(
      `${method}: every RPC failed: ` + attempts.map((a) => `${a.url} -> ${a.error}`).join("; "),
    );
    this.name = "RpcUnavailableError";
    this.attempts = attempts;
  }
}

/** The RPC answered, with a JSON-RPC error. This is an answer, not an outage. */
export class RpcResponseError extends Error {
  readonly code: number;
  readonly data: unknown;
  readonly rpcUrl: string;

  constructor(rpcUrl: string, code: number, message: string, data: unknown) {
    super(message);
    this.name = "RpcResponseError";
    this.code = code;
    this.data = data;
    this.rpcUrl = rpcUrl;
  }
}

export interface KizuiClientOptions {
  /** Tried in order. Defaults to the chain's public RPC. */
  readonly rpcUrls?: readonly string[];
  /** Per-attempt timeout. Default 4000 ms. */
  readonly timeoutMs?: number;
  /**
   * Bounded retries on HTTP 429 against the same URL before moving to the
   * next one. Each retry is recorded in the final error. Default 2.
   */
  readonly rateLimitRetries?: number;
  /**
   * Pauses, in ms, between rounds over every URL while the RPCs are rate
   * limiting or hit a stale state layer. Bounded: once they are used up the
   * last error is thrown. Default PATIENT_PAUSES_MS, for long scans; pass
   * something short where a person is waiting for the answer.
   */
  readonly transientPausesMs?: readonly number[];
}

/** About a minute in all. A long scan would otherwise die on one burst of 429s. */
export const PATIENT_PAUSES_MS: readonly number[] = [2_000, 5_000, 10_000, 20_000, 30_000];

/**
 * A view of the client for one operation. Its publicClient records every URL
 * that answered a request made through it.
 */
export interface RpcSession {
  readonly publicClient: PublicClient;
  readonly answeredBy: () => readonly string[];
}

export interface KizuiClient {
  readonly rpcUrls: readonly string[];
  /** The URL that answered the most recent request through this client. */
  readonly lastAnsweredBy: () => string | null;
  /** Shared viem public client for chain 4663. */
  readonly publicClient: PublicClient;
  /** Start an operation whose answering RPC URLs are tracked separately. */
  readonly session: () => RpcSession;
  /** One raw JSON-RPC request with fallback. */
  readonly request: (method: string, params: readonly unknown[]) => Promise<{ result: unknown; rpcUrl: string }>;
}

export const robinhoodViemChain: Chain = defineChain({
  id: robinhoodChain.chainId,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [robinhoodChain.rpcUrl] } },
  blockExplorers: { default: { name: "Blockscout", url: robinhoodChain.explorerUrl } },
});

const DEFAULT_TIMEOUT_MS = 4000;

function describe(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") return "timeout";
    const cause = (err as { cause?: unknown }).cause;
    return cause instanceof Error ? `${err.message} (${cause.message})` : err.message;
  }
  return String(err);
}

/** The JSON-RPC error in a response's body; null when there is none. */
async function jsonRpcError(res: Response): Promise<{ code: number; message: string; data?: unknown } | null> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown; data?: unknown } } | null;
  const { code, message, data } = body?.error ?? {};
  return typeof code === "number" && typeof message === "string" ? { code, message, data } : null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createKizuiClient(options: KizuiClientOptions = {}): KizuiClient {
  const rpcUrls = [...(options.rpcUrls ?? [robinhoodChain.rpcUrl])];
  if (rpcUrls.length === 0) throw new Error("createKizuiClient: at least one RPC URL is required");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rateLimitRetries = options.rateLimitRetries ?? 2;
  const transientPausesMs = options.transientPausesMs ?? PATIENT_PAUSES_MS;
  let last: string | null = null;
  let nextId = 1;

  async function request(method: string, params: readonly unknown[]): Promise<{ result: unknown; rpcUrl: string }> {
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

  async function requestOnce(method: string, params: readonly unknown[]): Promise<{ result: unknown; rpcUrl: string }> {
    const attempts: RpcAttempt[] = [];
    for (const url of rpcUrls) {
      for (let retry = 0; ; retry++) {
        let res: Response;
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
        let body: { result?: unknown; error?: { code: number; message: string; data?: unknown } };
        try {
          body = (await res.json()) as typeof body;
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

  function makePublicClient(onAnswer?: (url: string) => void): PublicClient {
    return createPublicClient({
      chain: robinhoodViemChain,
      transport: custom(
        {
          async request({ method, params }: { method: string; params?: unknown }) {
            const { result, rpcUrl } = await request(method, (params as unknown[] | undefined) ?? []);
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
      const answered = new Set<string>();
      const publicClient = makePublicClient((url) => answered.add(url));
      return { publicClient, answeredBy: () => [...answered] };
    },
    request,
  };
}

/** How a request failed on every URL, judged by each URL's final attempt. */
export type OutageKind = "rate-limited" | "timeout" | "other";

/** Classifies an error that wraps RpcUnavailableError; null when it is not an outage. */
export function outageKind(err: unknown): OutageKind | null {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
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
 */
function isStaleLayer(err: unknown): boolean {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
    if (e instanceof RpcResponseError && /layer stale/i.test(e.message)) return true;
  }
  return false;
}

/** The RPC no longer keeps state for the block asked about. */
export class StateUnavailableError extends Error {
  constructor(blockNumber: bigint, cause: unknown) {
    super(`the RPC no longer serves state at block ${blockNumber}`, { cause });
    this.name = "StateUnavailableError";
  }
}

/** True when an operation failed because no RPC could serve it, rather than because of a bug. */
export function isRpcFailure(err: unknown): boolean {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
    if (e instanceof RpcUnavailableError || e instanceof StateUnavailableError) return true;
  }
  return false;
}

/** True when an RPC answered by refusing the request, rather than being out of reach. */
export function isRpcRefusal(err: unknown): boolean {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
    if (e instanceof RpcResponseError) return true;
  }
  return false;
}

function isPrunedState(err: unknown): boolean {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
    if (e instanceof RpcResponseError && /historical state|missing trie node/i.test(e.message)) return true;
  }
  return false;
}

export type CallResult = { status: "success"; result: unknown } | { status: "failure"; error: Error };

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
 */
export async function multicallChunks(
  pc: PublicClient,
  contracts: readonly unknown[],
  blockNumber: bigint,
  chunk: number,
  concurrency: number,
): Promise<CallResult[]> {
  const sentinel = { address: getAddress(robinhoodChain.usdg), abi: erc20Abi, functionName: "decimals" as const };
  const out = new Array<CallResult>(contracts.length);
  const queue: Array<[number, number]> = [];
  for (let i = 0; i < contracts.length; i += chunk) queue.push([i, Math.min(i + chunk, contracts.length)]);

  async function worker(): Promise<void> {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [from, to] = job;
      let res: CallResult[] | null = null;
      let failure: unknown = null;
      try {
        const r = (await pc.multicall({
          contracts: [...contracts.slice(from, to), sentinel] as never,
          allowFailure: true,
          blockNumber,
          deployless: true,
          batchSize: 0,
        })) as CallResult[];
        // With allowFailure an outage is reported on every call, not thrown.
        const check = r[r.length - 1]!;
        if (check.status === "failure") throw check.error;
        res = r;
      } catch (err) {
        failure = err;
      }
      if (res) {
        for (let k = from; k < to; k++) out[k] = res[k - from]!;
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
