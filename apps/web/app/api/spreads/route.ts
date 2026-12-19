import { apiRoute } from "../../../src/api.ts";
import { spreads, storedSpreads } from "../../../src/handlers.ts";
import { DEFAULT_SIZE_E6 } from "../../../src/market.ts";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async (ctx) => (await storedSpreads(ctx)) ?? spreads(ctx, { usdSizeE6: DEFAULT_SIZE_E6, symbols: null }));
