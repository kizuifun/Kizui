"use client";

import { useCallback, useEffect, useState } from "react";

type Answer<T> = { readonly data: T; readonly error: null } | { readonly data: null; readonly error: string };

/**
 * Reads one /api route. `error` is the API's own message, in plain words.
 * `retry` sends exactly the same request again.
 */
export function useApi<T>(path: string): { loading: boolean; data: T | null; error: string | null; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const request = `${attempt} ${path}`;
  const [done, setDone] = useState<{ request: string; answer: Answer<T> } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    void read<T>(path, abort.signal).then((answer) => {
      if (!abort.signal.aborted) setDone({ request, answer });
    });
    return () => abort.abort();
  }, [path, request]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const answer = done?.request === request ? done.answer : null;
  return { loading: answer === null, data: answer?.data ?? null, error: answer?.error ?? null, retry };
}

async function read<T>(path: string, signal: AbortSignal): Promise<Answer<T>> {
  let res: Response;
  try {
    res = await fetch(path, { signal });
  } catch {
    return { data: null, error: "The server could not be reached. Check your connection." };
  }
  try {
    const body = (await res.json()) as { ok: true; data: T } | { ok: false; error: { message: string } };
    return body.ok ? { data: body.data, error: null } : { data: null, error: sentence(body.error.message) };
  } catch {
    return { data: null, error: `The server answered with HTTP ${res.status} and nothing readable.` };
  }
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
