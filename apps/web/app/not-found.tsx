import type { Metadata } from "next";
import { ErrorPage } from "../src/ui/ErrorPage.tsx";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return <ErrorPage code="404">There is no page at this address.</ErrorPage>;
}
