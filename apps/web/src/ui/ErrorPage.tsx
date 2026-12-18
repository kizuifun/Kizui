import type { ReactNode } from "react";

/** A whole page for a failure. Plain links and no script, so it works when nothing else does. */
export function ErrorPage({ code, children, action }: { code: "404" | "500"; children: string; action?: ReactNode }) {
  return (
    <main className="error-page">
      <div className="panel">
        <span className="caption">Error</span>
        <h1>{code}</h1>
      </div>
      <p>{children}</p>
      <div className="line">
        {/* A full load on purpose: whatever broke in this one is left behind. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="btn primary" href="/">
          Go home
        </a>
        <a className="btn" href="/dislocations">
          See all stocks
        </a>
        {action}
      </div>
    </main>
  );
}
