import pkg from "../package.json" with { type: "json" };
import { ApiError, metaJson, NO_STORE, report, serve, STATUS } from "./api.js";
import { isTicker } from "./equity/index.js";
import { history, parseUsdSize, routeQuote, spreads } from "./handlers.js";
import { DEFAULT_SIZE_E6 } from "./market.js";

/** @import { ApiContext, Bindings } from "./api.js" */

/*
 * POST /api/mcp: the data routes as JSON-RPC 2.0 tools. Read-only. A tool that
 * writes, signs or takes a private key does not belong here. This file only
 * speaks the protocol and checks arguments; the answers come from handlers.js.
 */

const ROUTE = "/api/mcp";
const SERVER_INFO = { name: "kizui", version: pkg.version };

/**
 * Protocol revisions that open with an initialize handshake, newest first.
 * Later ones have none; their clients read the 400 below and fall back.
 */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL = -32603;
/** From the range JSON-RPC leaves to servers. It has no standard code for this. */
const RATE_LIMITED = -32000;

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

/** @typedef {Readonly<Record<string, unknown>>} Args */

/**
 * @typedef {object} Tool
 * @property {string} name
 * @property {string} description
 * @property {(tickers:string[] | null) => { properties:object, required?:string[] }} inputSchema `tickers` is null when the stocks could not be read just now.
 * @property {(ctx:ApiContext, args:Args) => Promise<ToolOutput>} run
 */

/**
 * @typedef {object} ToolOutput
 * @property {object} data
 * @property {object} [text] What to put in the text content when the data is too long to read there.
 */

const UNITS = "Amounts are decimal strings. A null means the value could not be read, never zero.";
const AGE = "meta gives the block, the RPC, the Wall Street source and session, the time of the oldest Wall Street price used (equityAt) and the time of this answer (answeredAt).";
const USD_SIZE = { type: "number", minimum: 10, maximum: 500_000 };

/** @type {Tool[]} */
const TOOLS = [
  {
    name: "get_stock_spreads",
    description:
      "Net spreads for every tokenized stock on Robinhood Chain that is verified on chain to implement ERC-8056 uiMultiplier and has a live pool, " +
      "each measured against the Wall Street price of one real share. " +
      "Every figure is net of the pool fee, the price impact of usdSize and gas, and token amounts are converted to real shares with uiMultiplier. " +
      "That is the difference from a raw DEX price, which includes none of it. " +
      "netSpreadBps is the net price per share against Wall Street: negative is cheaper on chain, positive is dearer. " +
      "roundTripUsd is what is left after buying and selling straight back on chain. " +
      "verdict is PROFITABLE only when the net price is below Wall Street and the round trip ends above zero, MARGINAL when only the first holds, " +
      "NOT_PROFITABLE when the net price is not below Wall Street, and UNPRICED when there is no usable Wall Street price. " +
      "Sorted best discount first. medianSwapGasUsd is the gas of one swap, the middle value over all stocks listed. unquoted lists stocks that no executable pool could fill at this size. " +
      "All stocks at the default size come from a snapshot taken every five minutes, and meta.takenAt says when. With symbols or another usdSize the chain is read now and takenAt is null. " +
      `${UNITS} ${AGE}`,
    inputSchema: (tickers) => ({
      properties: {
        symbols: {
          type: "array",
          description: "Only these stocks. Leave out for all of them.",
          items: { type: "string", ...(tickers ? { enum: tickers } : {}) },
          minItems: 1,
          uniqueItems: true,
        },
        usdSize: { ...USD_SIZE, default: 2500, description: "Size of the buy in US dollars. Price impact depends on it." },
      },
    }),
    async run(ctx, args) {
      only(args, ["symbols", "usdSize"]);
      const symbols = args.symbols ?? null;
      if (symbols !== null && !(Array.isArray(symbols) && symbols.length > 0 && symbols.every((s) => typeof s === "string"))) {
        throw new ApiError("BAD_PARAM", "symbols must be a non-empty array of ticker strings");
      }
      const usdSizeE6 = args.usdSize === undefined ? DEFAULT_SIZE_E6 : usdSize(args.usdSize);
      const data = await spreads(ctx, { usdSizeE6, symbols });
      // A token's symbol is free text chosen by whoever deployed it. Text that
      // is not a ticker never has a price, and is not handed to an agent to read.
      const shown = (row) => isTicker(row.symbol);
      return { data: { ...data, stocks: data.stocks.filter(shown), unquoted: data.unquoted.filter(shown) } };
    },
  },
  {
    name: "compare_stock_routes",
    description:
      "Every live pool for one Robinhood Chain stock at one exact size, ranked by net execution price, best first. " +
      "Net means after the pool fee, the price impact of this size and gas. Use it to pick where to trade, or to see what a size costs. " +
      "Each pool has its fee tier, quoted output, priceImpactBps (already inside every figure), gas, minAmountOut for the slippage given, and routerCall: the KizuiRouter function and its " +
      "arguments in order, in raw units, for exactly what was quoted. routerCall is null for a pool the router cannot execute, which is listed for comparison only. " +
      "netSpreadBps is against Wall Street: for a buy negative is good, for a sell positive is good. " +
      "Nothing is signed or sent, and the quote is only good until deadline. " +
      `${UNITS} ${AGE}`,
    inputSchema: () => ({
      properties: {
        symbol: { type: "string", description: "Ticker, one of the symbols get_stock_spreads lists." },
        usdSize: { ...USD_SIZE, description: "Size of the trade in US dollars. A sell is sized at the Wall Street price." },
        side: { type: "string", enum: ["buy", "sell"], default: "buy" },
        slippageBps: {
          type: "integer",
          minimum: 1,
          maximum: 1000,
          default: 50,
          description: "How far below the quote minAmountOut may be, in basis points.",
        },
      },
      required: ["symbol", "usdSize"],
    }),
    async run(ctx, args) {
      only(args, ["symbol", "usdSize", "side", "slippageBps"]);
      const symbol = ticker(args.symbol);
      const side = args.side ?? "buy";
      if (side !== "buy" && side !== "sell") throw new ApiError("BAD_PARAM", "side must be buy or sell");
      const slippageBps = BigInt(wholeNumber("slippageBps", args.slippageBps, 1, 1000, 50));
      return { data: await routeQuote(ctx, { symbol, usdSizeE6: usdSize(args.usdSize), side, slippageBps }) };
    },
  },
  {
    name: "get_spread_history",
    description:
      "How often one Robinhood Chain stock has actually been worth buying against Wall Street. " +
      "Use it to decide whether a gap seen now is a pattern or a blip: a discount that shows up in many snapshots, or holds for a long run, can be planned around; " +
      "one that shows up once probably cannot. " +
      "Built from stored snapshots of a 2500 USD buy, taken every five minutes, each net of the pool fee, price impact and gas. " +
      "profitableSnapshots out of totalSnapshots is how often it was PROFITABLE. Judge it by totalSnapshots: few snapshots prove little. " +
      "bestNetSpreadBps is the lowest net spread seen; negative is cheaper than Wall Street. " +
      "longestProfitableRunMinutes is the time from the first to the last snapshot of the longest unbroken PROFITABLE run: " +
      "0 means it was seen in one snapshot only, null means never. A missing snapshot ends a run. " +
      "The series itself is in structuredContent: readings every five minutes for the last seven days, hourly before that. " +
      `${UNITS} ${AGE} Here they describe the newest snapshot.`,
    inputSchema: () => ({
      properties: {
        symbol: { type: "string", description: "Ticker, for example one get_stock_spreads lists." },
        days: { type: "integer", minimum: 1, maximum: 30, default: 7, description: "How far back to look." },
      },
      required: ["symbol"],
    }),
    async run(ctx, args) {
      only(args, ["symbol", "days"]);
      const symbol = ticker(args.symbol);
      const { summary, readings, hourly, ...about } = await history(ctx, { symbol, days: wholeNumber("days", args.days, 1, 30, 7) });
      const { snapshots: totalSnapshots, profitableSnapshots, bestNetSpreadBps, longestProfitableRunMinutes } = summary;
      const head = { ...about, totalSnapshots, profitableSnapshots, bestNetSpreadBps, longestProfitableRunMinutes };
      return {
        data: { ...head, readings, hourly },
        text: { ...head, series: "in structuredContent, as readings and hourly" },
      };
    },
  },
];

/**
 * @param {Args} args
 * @param {string[]} known
 */
function only(args, known) {
  const extra = Object.keys(args).find((k) => !known.includes(k));
  if (extra !== undefined) {
    throw new ApiError("BAD_PARAM", `unknown argument ${JSON.stringify(extra.slice(0, 40))}; expected ${known.join(", ")}`);
  }
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function ticker(value) {
  if (typeof value !== "string") throw new ApiError("BAD_PARAM", "symbol is required and must be a string");
  return value;
}

/**
 * @param {unknown} value
 * @returns {bigint}
 */
function usdSize(value) {
  // String() gives back the decimal the caller wrote, so the amount is exact from here on.
  return parseUsdSize(typeof value === "number" ? String(value) : "");
}

/**
 * @param {string} name
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function wholeNumber(name, value, min, max, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new ApiError("BAD_PARAM", `${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

/**
 * Runs a tool and shapes its answer. Throws ApiError for a bad call.
 * @param {ApiContext} ctx
 * @param {unknown} name
 * @param {unknown} args
 */
async function callTool(ctx, name, args) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) {
    const given = typeof name === "string" ? JSON.stringify(name.slice(0, 80)) : "none given";
    throw new ApiError("BAD_PARAM", `unknown tool: ${given}. Tools: ${TOOLS.map((t) => t.name).join(", ")}`);
  }
  if (args !== undefined && !isObject(args)) throw new ApiError("BAD_PARAM", "arguments must be an object");
  const { data, text } = await tool.run(ctx, args ?? {});
  const meta = { ...metaJson(ctx), answeredAt: new Date().toISOString() };
  return {
    content: [{ type: "text", text: JSON.stringify({ ...(text ?? data), meta }) }],
    structuredContent: { ...data, meta },
    isError: false,
  };
}

/** @param {ApiContext} ctx */
async function listTools(ctx) {
  let tickers = null;
  try {
    const { stocks, unquoted } = await spreads(ctx, { usdSizeE6: DEFAULT_SIZE_E6, symbols: null });
    tickers = [...new Set([...stocks, ...unquoted].map((s) => s.symbol).filter(isTicker))].sort();
  } catch (err) {
    // The tools are still what they are. Only the list of symbols is missing.
    report(`${ROUTE} tools/list`, err);
  }
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: { type: "object", ...t.inputSchema(tickers?.length ? tickers : null), additionalProperties: false },
    annotations: { readOnlyHint: true },
  }));
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

/** @typedef {string | number | null} Id */

/**
 * @param {unknown} x
 * @returns {x is Record<string, unknown>}
 */
const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * @param {unknown} body
 * @param {number} [status]
 * @param {Record<string, string>} [headers]
 * @returns {Response}
 */
function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { "cache-control": NO_STORE, ...headers } });
}

/**
 * @param {Id} id
 * @param {unknown} result
 */
const rpcResult = (id, result) => json({ jsonrpc: "2.0", id, result });

/**
 * @param {Id} id
 * @param {number} code
 * @param {string} message
 * @param {number} [status]
 * @param {object} [data]
 * @param {Record<string, string>} [headers]
 * @returns {Response}
 */
function rpcError(id, code, message, status = 200, data, headers) {
  return json({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } }, status, headers);
}

/**
 * @param {ApiError} err
 * @returns {number}
 */
function rpcCode(err) {
  switch (err.code) {
    case "BAD_PARAM":
    case "BAD_SIZE":
    case "UNKNOWN_SYMBOL":
      return INVALID_PARAMS;
    case "RATE_LIMITED":
      return RATE_LIMITED;
    default:
      return INTERNAL;
  }
}

/**
 * For a failure before the message was read, so there is no id to answer to.
 * @param {ApiError} err
 * @param {Record<string, string>} [headers]
 */
const refuse = (err, headers) =>
  rpcError(null, rpcCode(err), err.message, STATUS[err.code], { code: err.code }, headers);

/**
 * @param {Request} request
 * @param {ApiContext} ctx
 * @returns {Promise<Response>}
 */
async function answer(request, ctx) {
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return rpcError(null, INVALID_REQUEST, "Content-Type must be application/json", 415);
  }
  let message;
  try {
    message = JSON.parse(await request.text());
  } catch {
    return rpcError(null, PARSE_ERROR, "the body is not valid JSON", 400);
  }
  // A batch would fit any number of calls into one rate-limited request.
  if (Array.isArray(message)) return rpcError(null, INVALID_REQUEST, "batches are not supported, send one message per request", 400);
  if (!isObject(message)) return rpcError(null, INVALID_REQUEST, "the body must be a JSON-RPC 2.0 request object", 400);
  if (!("jsonrpc" in message) && "name" in message) return answerDirect(ctx, message);

  const { id = null, method, params } = message;
  if (id !== null && typeof id !== "string" && typeof id !== "number") {
    return rpcError(null, INVALID_REQUEST, "id must be a string or a number", 400);
  }
  if (message.jsonrpc !== "2.0" || typeof method !== "string") {
    return rpcError(id, INVALID_REQUEST, 'expected jsonrpc "2.0" and a method', 400);
  }
  const version = request.headers.get("mcp-protocol-version");
  if (version !== null && method !== "initialize" && !PROTOCOL_VERSIONS.includes(version)) {
    return rpcError(id, INVALID_REQUEST, `unsupported protocol version; send initialize. Supported: ${PROTOCOL_VERSIONS.join(", ")}`, 400);
  }
  // A message without an id is a notification. It gets no answer, not even an error.
  if (!("id" in message)) return new Response(null, { status: 202, headers: { "cache-control": NO_STORE } });
  if (params !== undefined && !isObject(params)) return rpcError(id, INVALID_PARAMS, "params must be an object");

  switch (method) {
    case "initialize": {
      const asked = params?.protocolVersion;
      const protocolVersion = typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return rpcResult(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: await listTools(ctx) });
    case "tools/call":
      try {
        return rpcResult(id, await callTool(ctx, params?.name, params?.arguments));
      } catch (err) {
        const known = report(`${ROUTE} tools/call`, err);
        return rpcError(id, rpcCode(known), known.message, 200, { code: known.code });
      }
    default:
      return rpcError(id, METHOD_NOT_FOUND, `method not found: ${method.slice(0, 80)}`);
  }
}

/**
 * A plain { name, arguments } body: the same tool result, without the JSON-RPC envelope.
 * @param {ApiContext} ctx
 * @param {Record<string, unknown>} body
 * @returns {Promise<Response>}
 */
async function answerDirect(ctx, body) {
  try {
    return json(await callTool(ctx, body.name, body.arguments));
  } catch (err) {
    const { code, message } = report(`${ROUTE} direct call`, err);
    return json(
      { content: [{ type: "text", text: `${code}: ${message}` }], structuredContent: { error: { code, message } }, isError: true },
      STATUS[code],
    );
  }
}

/**
 * @param {Request} request
 * @param {Bindings} bindings
 */
export const mcpPost = (request, bindings) => serve(request, bindings, (ctx) => answer(request, ctx), refuse);

/**
 * @param {Request} request
 * @param {Bindings} bindings
 */
export const mcpManifest = (request, bindings) =>
  serve(
    request,
    bindings,
    async () => {
      // A protocol client opening an event stream, which this server does not offer.
      if (/text\/event-stream/i.test(request.headers.get("accept") ?? "")) {
        return rpcError(null, INVALID_REQUEST, "no event stream here, use POST", 405, undefined, { allow: "POST" });
      }
      return json({ ...SERVER_INFO, tools: TOOLS.map(({ name, description }) => ({ name, description })) });
    },
    refuse,
  );
