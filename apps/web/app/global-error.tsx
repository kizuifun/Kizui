"use client";

import { ErrorPage } from "../src/ui/ErrorPage.tsx";
import "./tokens.css";
import "./kizui.css";
import "./site.css";

/** Stands in for the whole document when the layout itself fails. */
export default function GlobalError() {
  return (
    <html lang="en">
      <head>
        <title>Error 500, Kizui</title>
      </head>
      <body>
        <ErrorPage code="500">The server failed while it was building this page.</ErrorPage>
      </body>
    </html>
  );
}
