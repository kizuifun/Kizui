import type { Metadata } from "next";
import { ErrorPage } from "../../src/ui/ErrorPage.tsx";

export const metadata: Metadata = { title: "Error 500", robots: { index: false } };

/**
 * The page for /500, and what worker.ts sends when another page fails. Inside
 * the browser a failure shows app/error.tsx or app/global-error.tsx.
 */
export default function ServerError() {
  return <ErrorPage code="500">The server failed while it was building this page.</ErrorPage>;
}
