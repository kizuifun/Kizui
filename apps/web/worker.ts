import site from "./.open-next/worker.js";
import { withErrorPage } from "./src/failure.ts";

type Rest = [env: unknown, ctx: unknown];

/** The Worker that wrangler.jsonc names. The build writes the site itself into .open-next. */
const worker = {
  fetch: (request: Request, ...rest: Rest) => withErrorPage(request, (r) => site.fetch(r, ...rest)),
};
export default worker;
