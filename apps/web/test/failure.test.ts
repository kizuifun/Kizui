import { describe, expect, it } from "vitest";
import { withErrorPage } from "../src/failure.ts";

const html = { headers: { accept: "text/html,*/*" } };

/** A site whose error page works and whose every other address answers with `status`. */
function site(status: number) {
  const asked: string[] = [];
  const handle = async (r: Request) => {
    const { pathname } = new URL(r.url);
    asked.push(pathname);
    return pathname === "/server-error" ? new Response("the error page", { headers: { "content-type": "text/html" } }) : new Response("as it was", { status });
  };
  return { asked, get: (path: string, init?: RequestInit) => withErrorPage(new Request(`https://kizui.test${path}`, init), handle) };
}

describe("withErrorPage", () => {
  it("sends the error page with status 500 when a document fails", async () => {
    const res = await site(500).get("/desk", html);
    expect([res.status, await res.text(), res.headers.get("cache-control")]).toEqual([500, "the error page", "no-store"]);
  });

  it("answers /500 with it", async () => {
    const { asked, get } = site(200);
    expect((await get("/500", html)).status).toBe(500);
    expect(asked).toEqual(["/server-error"]);
  });

  it("leaves everything else alone", async () => {
    for (const [status, path, init] of [
      [200, "/desk", html],
      [404, "/nope", html],
      [500, "/api/spreads", html],
      [500, "/desk", { headers: { rsc: "1", accept: "text/html" } }],
      [500, "/desk", { method: "POST", ...html }],
    ] as const) {
      const res = await site(status).get(path, init);
      expect([res.status, await res.text()]).toEqual([status, "as it was"]);
    }
  });
});
