import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker.js";

/** A site whose pages are its addresses, apart from those that `broken` names. */
function site(...broken) {
  const ASSETS = {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (broken.includes(pathname)) throw new Error("the static files do not answer");
      return new Response(pathname, { headers: { "content-type": "text/html" } });
    },
  };
  return (path) => worker.fetch(new Request(`https://kizui.test${path}`), { ASSETS }, { waitUntil: () => undefined });
}

afterEach(() => vi.restoreAllMocks());

describe("the error page", () => {
  it("is sent with status 500 when a page fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await site("/desk")("/desk");
    expect([res.status, await res.text()]).toEqual([500, "/server-error"]);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(logged).toHaveBeenCalledWith("/desk: Error");
  });

  it("has status 500 at its own addresses too", async () => {
    for (const path of ["/500", "/server-error"]) {
      const res = await site()(path);
      expect([res.status, await res.text()]).toEqual([500, "/server-error"]);
    }
  });
});
