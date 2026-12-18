import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createKizuiClient, formatFixed, isRpcFailure, type KizuiClient, type MarketSession } from "@kizui/sdk";
import { authenticateApiKey, countRequest, openDb, writeAudit, type Db } from "./db.ts";
import { EquityUnavailableError } from "./equity/index.ts";
import { describeError, parseRpcUrls, rpcLabel } from "./rpc.ts";

export const NO_STORE = "private, no-cache, no-store, must-revalidate";

const STATUS = {
  RPC_UNAVAILABLE: 503,
  EQUITY_UNAVAILABLE: 503,
  UNKNOWN_SYMBOL: 404,
  BAD_SIZE: 400,
  BAD_PARAM: 400,
  RATE_LIMITED: 429,
  INTERNAL: 500,
} as const;

export type ApiCode = keyof typeof STATUS;

/** Thrown by a handler to answer with a specific code. The message is sent to the caller. */
export class ApiError extends Error {
  readonly code: ApiCode;

  constructor(code: ApiCode, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

/** Bindings and secrets the API reads. */
export interface ApiEnv {
  readonly DB: { readonly connectionString: string };
  /** Comma-separated RPC URLs, tried in order. Unset means the public RPC. */
  readonly RPC_URLS?: string;
}

/** Where the figures in a response came from. Handlers fill in what applies; the rest stays null. */
export interface ApiMeta {
  blockNumber: bigint | null;
  rpc: string | null;
  equitySource: string | null;
  equitySession: MarketSession | null;
  equityAt: string | null;
}

export interface ApiContext {
  readonly params: URLSearchParams;
  readonly env: ApiEnv;
  readonly sql: Db;
  readonly client: KizuiClient;
  readonly meta: ApiMeta;
}

export function setChainMeta(meta: ApiMeta, from: { readonly blockNumber: bigint; readonly rpcUrls: readonly string[] }): void {
  meta.blockNumber = from.blockNumber;
  meta.rpc = rpcLabel(from.rpcUrls);
}

/** A fixed-point value as a plain decimal string; null stays null. */
export function decimal(value: bigint | null, decimals: number): string | null {
  return value === null ? null : formatFixed(value, decimals, { grouping: false });
}

const WINDOW_MS = 60_000;
const ANONYMOUS_PER_MINUTE = 60;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Counts the request and decides whether it may go on. A live API key has its
 * own budget. An unknown or revoked one counts against the caller's IP, so
 * made-up keys do not buy a fresh budget each.
 */
async function admit(sql: Db, request: Request): Promise<{ allowed: boolean; keyPrefix: string | null; retryAfter: number }> {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const hash = bearer ? await sha256Hex(bearer) : null;
  const key = hash ? await authenticateApiKey(sql, hash) : null;
  // Cloudflare always sets this header and overwrites one sent by the caller.
  const caller = key ? `key:${hash}` : `ip:${request.headers.get("cf-connecting-ip") ?? "unknown"}`;

  const now = Date.now();
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const count = await countRequest(sql, caller, new Date(windowStart));
  return {
    allowed: count <= BigInt(key ? key.rate_per_min : ANONYMOUS_PER_MINUTE),
    keyPrefix: key?.prefix ?? null,
    retryAfter: Math.max(1, Math.ceil((windowStart + WINDOW_MS - now) / 1000)),
  };
}

function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof EquityUnavailableError) return new ApiError("EQUITY_UNAVAILABLE", "Wall Street prices are unavailable right now");
  if (isRpcFailure(err)) return new ApiError("RPC_UNAVAILABLE", "the chain RPC is not answering right now");
  return new ApiError("INTERNAL", "something went wrong");
}

function failure(err: ApiError, headers: Record<string, string> = {}): Response {
  return Response.json(
    { ok: false, error: { code: err.code, message: err.message } },
    { status: STATUS[err.code], headers: { "cache-control": NO_STORE, ...headers } },
  );
}

/**
 * Wraps every /api handler: rate limit first, then the handler, then the
 * envelope and the audit row. A handler returns its data or throws.
 */
export function apiRoute(handler: (ctx: ApiContext) => Promise<unknown>): (request: Request) => Promise<Response> {
  return async (request) => {
    const started = Date.now();
    const url = new URL(request.url);
    const cloudflare = getCloudflareContext();
    const env = cloudflare.env as unknown as ApiEnv;
    const sql = openDb(env.DB);
    const meta: ApiMeta = { blockNumber: null, rpc: null, equitySource: null, equitySession: null, equityAt: null };
    let keyPrefix: string | null = null;

    let response: Response;
    try {
      const admission = await admit(sql, request);
      keyPrefix = admission.keyPrefix;
      if (admission.allowed) {
        // Someone is waiting, so a busy RPC is reported in seconds instead of waited out.
        const client = createKizuiClient({ rpcUrls: parseRpcUrls(env.RPC_URLS), transientPausesMs: [1_000] });
        const data = await handler({ params: url.searchParams, env, sql, client, meta });
        response = Response.json(
          { ok: true, data, meta: { ...meta, blockNumber: meta.blockNumber?.toString() ?? null, tookMs: Date.now() - started } },
          { headers: { "cache-control": NO_STORE } },
        );
      } else {
        response = failure(new ApiError("RATE_LIMITED", "too many requests, try again shortly"), {
          "retry-after": String(admission.retryAfter),
        });
      }
    } catch (err) {
      const known = toApiError(err);
      if (known !== err) console.error(`${url.pathname}: ${describeError(err)}`);
      response = failure(known);
    }

    const audit = writeAudit(sql, {
      route: url.pathname,
      status: response.status,
      key_prefix: keyPrefix,
      duration_ms: Date.now() - started,
      block_number: meta.blockNumber,
    })
      .catch((err: unknown) => console.error(`audit: ${describeError(err)}`))
      .finally(() => sql.end({ timeout: 5 }));
    cloudflare.ctx.waitUntil(audit);
    return response;
  };
}
