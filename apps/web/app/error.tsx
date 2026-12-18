"use client";

import { Button } from "../src/ui/components.tsx";
import { ErrorPage } from "../src/ui/ErrorPage.tsx";

export default function PageError({ reset }: { reset: () => void }) {
  return (
    <ErrorPage code="500" action={<Button onClick={reset}>Try again</Button>}>
      This page failed while it was being built.
    </ErrorPage>
  );
}
