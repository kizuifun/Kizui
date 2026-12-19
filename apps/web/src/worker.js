import { NO_STORE } from "./api.js";
import { ROUTES } from "./routes.js";

/*
 * The one Worker behind kizui.fun: the API, and the pages that the build put
 * into dist. Most pages never reach this file. Cloudflare serves them as they
 * are, and wrangler.toml lists the few paths that come here first.
 */

/**
 * @param {Request} request
 * @param {{ ASSETS:{ fetch:(request:Request) => Promise<Response> } }} env
 * @param {{ waitUntil:(work:Promise<unknown>) => void }} ctx
 * @returns {Promise<Response>}
 */
async function answer(request, env, ctx) {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return new Response(null, { status: 308, headers: { location: (pathname.replace(/\/+$/, "").replace(/^\/{2,}/, "/") || "/") + url.search } });
  }
  if (Object.hasOwn(ROUTES, pathname)) return callRoute(ROUTES[pathname], request, { env, ctx });

  const page = (path, status) => readPage(env, url, path, status);
  if (pathname === "/500" || pathname === "/server-error") return page("/server-error", 500);
  const symbol = /^\/history\/([^/]+)$/.exec(pathname)?.[1];
  if (symbol !== undefined) return historyOf(symbol, await page("/history", 200));
  if (pathname.startsWith("/api/") || pathname === "/api" || pathname === "/404" || pathname.endsWith(".html")) return page("/404", 404);
  return env.ASSETS.fetch(request);
}

/**
 * Answers an API request, or says which methods the route has.
 * @param {Record<string, Handler>} route
 * @param {Request} request
 * @param {Bindings} bindings
 * @returns {Promise<Response>}
 */
async function callRoute(route, request, bindings) {
  const { method } = request;
  if (Object.hasOwn(route, method)) return route[method](request, bindings);
  const headers = { "cache-control": NO_STORE };
  if (method === "HEAD") {
    const { status, headers: own } = await route.GET(request, bindings);
    return new Response(null, { status, headers: own });
  }
  const allow = [...Object.keys(route), "HEAD", "OPTIONS"].sort().join(", ");
  return method === "OPTIONS" ? new Response(null, { status: 204, headers: { ...headers, allow } }) : new Response(null, { status: 405, headers });
}

/**
 * One of the pages in dist, under a status of its own.
 * @param {{ ASSETS:{ fetch:(request:Request) => Promise<Response> } }} env
 * @param {URL} url
 * @param {string} path
 * @param {number} status
 * @returns {Promise<Response>}
 */
async function readPage(env, url, path, status) {
  const page = await env.ASSETS.fetch(new Request(new URL(path, url)));
  const headers = new Headers(page.headers);
  // This answer is not the file's own, so the file's tag must not vouch for it.
  headers.delete("etag");
  headers.set("cache-control", NO_STORE);
  return new Response(page.body, { status, headers });
}

/**
 * The history page, opened on one stock: /history/NVDA.
 * @param {string} given The symbol as it stands in the address.
 * @param {Response} page
 * @returns {Response}
 */
function historyOf(given, page) {
  let symbol = given;
  try {
    symbol = decodeURIComponent(given);
  } catch {
    // Not an encoding of anything. The API will say it knows no such stock.
  }
  symbol = symbol.slice(0, 40).toUpperCase();
  const text = (value) => ({ element: (el) => void el.setInnerContent(value) });
  return new HTMLRewriter()
    .on("title", text(`${symbol} history, Kizui`))
    .on("[data-history]", { element: (el) => void el.setAttribute("data-history", symbol) })
    .on("[data-history-title]", text(`${symbol} history`))
    .on("[data-history-symbol]", text(symbol))
    .transform(page);
}

/**
 * @import { Bindings } from "./api.js"
 * @import { Handler } from "./routes.js"
 */

export default {
  /** A failure nobody expected gets the error page, so that a reader is not left with a blank one. */
  async fetch(request, env, ctx) {
    try {
      return await answer(request, env, ctx);
    } catch (err) {
      console.error(`${new URL(request.url).pathname}: ${err?.name ?? "error"}`);
      return readPage(env, new URL(request.url), "/server-error", 500);
    }
  },
};
