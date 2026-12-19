import { parseFixed } from "@kizui/sdk";
import { ApiError, apiRoute } from "../../../src/api.ts";
import { storedHistory } from "../../../src/handlers.ts";

export const dynamic = "force-dynamic";

const DEFAULT_DAYS = "7";
const MAX_DAYS = 30n;

export const GET = apiRoute((ctx) => {
  const days = parseFixed(ctx.params.get("days") ?? DEFAULT_DAYS, 0);
  if (days === null || days < 1n || days > MAX_DAYS) throw new ApiError("BAD_PARAM", "days must be a whole number from 1 to 30");
  return storedHistory(ctx, { symbol: ctx.params.get("symbol") ?? "", days: Number(days) });
});
