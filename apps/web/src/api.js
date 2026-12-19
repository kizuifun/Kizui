import { createKizuiClient, isRpcFailure } from "@kizui/sdk";
import { authenticateApiKey, countRequest, openDb, writeAudit } from "./db.js";
import { EquityUnavailableError } from "./equity/index.js";
import { describeError, parseRpcUrls, rpcLabel } from "./rpc.js";

export { decimal } from "./decimal.js";

/**
 * @import { KizuiClient } from "@kizui/sdk/client.js"
 * @import { MarketSession } from "@kizui/sdk/types.js"
 * @import { Db, NewestSnapshot } from "./db.js"
 */

export const NO_STORE = "private, no-cache, no-store, must-revalidate";

export const STATUS = {
  RPC_UNAVAILABLE: 503,
  EQUITY_UNAVAILABLE: 503,
  UNKNOWN_SYMBOL: 404,
  BAD_SIZE: 400,
  BAD_PARAM: 400,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

/** @typedef {keyof typeof STATUS} ApiCode */

/** Thrown by a handler to answer with a specific code. The message is sent to the caller. */
export class ApiError extends Error {
  /**
   * @param {ApiCode} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

/**
 * Bindings and secrets the API reads.
 * @typedef {object} ApiEnv
 * @property {{ connectionString:string }} DB
 * @property {string} [RPC_URLS] Comma-separated RPC URLs, tried in order. Unset means the public RPC.
 */

/**
 * What Cloudflare hands the Worker with each request.
 * @typedef {object} Bindings
 * @property {ApiEnv} env
 * @property {{ waitUntil:(work:Promise<unknown>) => void }} ctx
 */

/**
 * Where the figures in a response came from. Handlers fill in what applies; the rest stays null.
 * @typedef {object} ApiMeta
 * @property {string | null} takenAt When the stored snapshot that answers was taken. null when the chain was read for this answer.
 * @property {bigint | null} blockNumber
 * @property {string | null} rpc
 * @property {string | null} equitySource
 * @property {MarketSession | null} equitySession
 * @property {string | null} equityAt
 */

/**
 * @typedef {object} ApiContext
 * @property {URLSearchParams} params
 * @property {ApiEnv} env
 * @property {Db} sql
 * @property {KizuiClient} client
 * @property {ApiMeta} meta
 * @property {number} started
 */

/**
 * The provenance every answer carries.
 * @param {ApiContext} ctx
 */
export function metaJson({ meta, started }) {
  return { ...meta, blockNumber: meta.blockNumber?.toString() ?? null, tookMs: Date.now() - started };
}

/**
 * @param {ApiMeta} meta
 * @param {object} from
 * @param {bigint} from.blockNumber
 * @param {string[]} from.rpcUrls
 */
export function setChainMeta(meta, from) {
  meta.blockNumber = from.blockNumber;
  meta.rpc = rpcLabel(from.rpcUrls);
}

/**
 * @param {ApiMeta} meta
 * @param {Omit<NewestSnapshot, "id" | "age_seconds">} from
 */
export function setSnapshotMeta(meta, from) {
  meta.takenAt = from.taken_at.toISOString();
  meta.blockNumber = from.block_number;
  meta.rpc = from.rpc_url;
  meta.equitySource = from.equity_source;
  meta.equitySession = from.equity_session;
  meta.equityAt = from.equity_at.toISOString();
}

/** Data that is JSON already, to be sent as it is. */
export class JsonText {
  /** @param {string} text */
  constructor(text) {
    this.text = text;
  }
}

const WINDOW_MS = 60_000;
const ANONYMOUS_PER_MINUTE = 60;

/**
 * @param {string} text
 * @returns {Promise<string>}
 */
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Counts the request and decides whether it may go on. A live API key has its
 * own budget. An unknown or revoked one counts against the caller's IP, so
 * made-up keys do not buy a fresh budget each.
 * @param {Db} sql
 * @param {Request} request
 * @returns {Promise<{ allowed:boolean, keyPrefix:string | null, retryAfter:number }>}
 */
async function admit(sql, request) {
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

/**
 * @param {unknown} err
 * @returns {ApiError}
 */
function toApiError(err) {
  if (err instanceof ApiError) return err;
  if (err instanceof EquityUnavailableError) return new ApiError("EQUITY_UNAVAILABLE", "Wall Street prices are unavailable right now");
  if (isRpcFailure(err)) return new ApiError("RPC_UNAVAILABLE", "the chain RPC is not answering right now");
  return new ApiError("INTERNAL", "the server failed before it could answer");
}

/**
 * Turns any error into one a caller may see, and logs it when it was not raised on purpose.
 * @param {string} where
 * @param {unknown} err
 * @returns {ApiError}
 */
export function report(where, err) {
  const known = toApiError(err);
  if (known !== err) console.error(`${where}: ${describeError(err)}`);
  return known;
}

/** @typedef {(err:ApiError, headers?:Record<string, string>) => Response} Failure */

/** @type {Failure} */
const failure = (err, headers = {}) =>
  Response.json(
    { ok: false, error: { code: err.code, message: err.message } },
    { status: STATUS[err.code], headers: { "cache-control": NO_STORE, ...headers } },
  );

/**
 * Runs every /api request: rate limit first, then `handle`, then the audit
 * row. `fail` shapes a refusal or an error that `handle` let through.
 * @param {Request} request
 * @param {Bindings} bindings
 * @param {(ctx:ApiContext) => Promise<Response>} handle
 * @param {Failure} [fail]
 * @returns {Promise<Response>}
 */
export async function serve(request, { env, ctx }, handle, fail = failure) {
  const started = Date.now();
  const url = new URL(request.url);
  let sql;
  try {
    sql = openDb(env.DB);
  } catch (err) {
    return fail(report(url.pathname, err));
  }
  const meta = { takenAt: null, blockNumber: null, rpc: null, equitySource: null, equitySession: null, equityAt: null };
  let keyPrefix = null;

  let response;
  try {
    const admission = await admit(sql, request);
    keyPrefix = admission.keyPrefix;
    if (admission.allowed) {
      // Someone is waiting, so a busy RPC is reported in seconds instead of waited out.
      const client = createKizuiClient({ rpcUrls: parseRpcUrls(env.RPC_URLS), transientPausesMs: [1_000] });
      response = await handle({ params: url.searchParams, env, sql, client, meta, started });
    } else {
      response = fail(new ApiError("RATE_LIMITED", "too many requests, try again shortly"), {
        "retry-after": String(admission.retryAfter),
      });
    }
  } catch (err) {
    response = fail(report(url.pathname, err));
  }

  const audit = writeAudit(sql, {
    route: url.pathname,
    status: response.status,
    key_prefix: keyPrefix,
    duration_ms: Date.now() - started,
    block_number: meta.blockNumber,
  })
    .catch((err) => console.error(`audit: ${describeError(err)}`))
    .finally(() => sql.end({ timeout: 5 }));
  ctx.waitUntil(audit);
  return response;
}

/**
 * A GET route in the REST envelope. The handler returns its data, or the JSON of it, or throws.
 * @param {(ctx:ApiContext) => Promise<unknown>} handler
 * @returns {(request:Request, bindings:Bindings) => Promise<Response>}
 */
export function apiRoute(handler) {
  return (request, bindings) =>
    serve(request, bindings, async (ctx) => {
      const data = await handler(ctx);
      const json = data instanceof JsonText ? data.text : JSON.stringify(data);
      return new Response(`{"ok":true,"data":${json},"meta":${JSON.stringify(metaJson(ctx))}}`, {
        headers: { "content-type": "application/json", "cache-control": NO_STORE },
      });
    });
}
