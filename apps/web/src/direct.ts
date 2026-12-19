import * as chainStatus from "../app/api/chain-status/route.ts";
import * as history from "../app/api/history/route.ts";
import * as mcp from "../app/api/mcp/route.ts";
import * as pools from "../app/api/pools/route.ts";
import * as routeQuote from "../app/api/route-quote/route.ts";
import * as spreads from "../app/api/spreads/route.ts";
import { withBindings, type Bindings } from "./bindings.ts";

/*
 * The API routes, answered by the Worker itself. Passing them through Next
 * costs more than answering them, and Cloudflare cuts off a request that works
 * for too long. The routes are the same files that `next dev` serves.
 */

type Handler = (request: Request) => Promise<Response>;

const ROUTES: Readonly<Record<string, { readonly GET: Handler; readonly POST?: Handler }>> = {
  "/api/chain-status": chainStatus,
  "/api/history": history,
  "/api/mcp": mcp,
  "/api/pools": pools,
  "/api/route-quote": routeQuote,
  "/api/spreads": spreads,
};

/** Answers an API request, or returns null for one that Next has to answer. Called by worker.ts. */
export function answerDirectly(request: Request, bindings: Bindings): Promise<Response> | null {
  const { pathname } = new URL(request.url);
  const route = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : undefined;
  const handler = request.method === "GET" ? route?.GET : request.method === "POST" ? route?.POST : undefined;
  return handler ? withBindings(bindings, () => handler(request)) : null;
}
