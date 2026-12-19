import { AsyncLocalStorage } from "node:async_hooks";
import { getCloudflareContext } from "@opennextjs/cloudflare";

/** What Cloudflare hands a Worker with each request. */
export interface Bindings {
  readonly env: unknown;
  readonly ctx: { waitUntil(work: Promise<unknown>): void };
}

const given = new AsyncLocalStorage<Bindings>();

/** Runs a route that worker.ts answers itself, without Next around it. */
export const withBindings = <T>(bindings: Bindings, run: () => T): T => given.run(bindings, run);

/** The bindings of this request, from worker.ts or, under `next dev`, from Next. */
export const bindings = (): Bindings => given.getStore() ?? (getCloudflareContext() as Bindings);
