/*
 * When a page fails on the server, Next answers with a document that only a
 * script can fill. This puts the prerendered error page in its place, so that
 * a reader without scripts sees it too. Used by worker.ts.
 */

type Handle = (request: Request) => Promise<Response>;

const ERROR_PAGE = "/server-error";

const wantsDocument = (request: Request) =>
  request.method === "GET" && !request.headers.has("rsc") && (request.headers.get("accept") ?? "").includes("text/html");

export async function withErrorPage(request: Request, handle: Handle): Promise<Response> {
  const { pathname } = new URL(request.url);
  const asked = pathname === "/500" || pathname === ERROR_PAGE;
  if (!asked) {
    const answer = await handle(request);
    if (answer.status !== 500 || pathname.startsWith("/api/") || !wantsDocument(request)) return answer;
    await answer.body?.cancel();
  }
  const page = await handle(new Request(new URL(ERROR_PAGE, request.url), { headers: { accept: "text/html" } }));
  const headers = new Headers(page.headers);
  headers.set("cache-control", "no-store");
  return new Response(page.body, { status: 500, headers });
}
