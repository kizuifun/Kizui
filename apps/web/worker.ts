import site from "./.open-next/worker.js";
import type { Bindings } from "./src/bindings.ts";
import { answerDirectly } from "./src/direct.ts";
import { withErrorPage } from "./src/failure.ts";

/** The Worker that wrangler.jsonc names. The build writes the site itself into .open-next. */
const worker = {
  fetch: (request: Request, env: unknown, ctx: Bindings["ctx"]) =>
    answerDirectly(request, { env, ctx }) ?? withErrorPage(request, (r) => site.fetch(r, env, ctx)),
};
export default worker;
