"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { ApiCode, metaJson } from "../api.ts";

export type Meta = ReturnType<typeof metaJson>;

export interface Answer<T> {
  /** True until the first answer, and again while a first answer is being retried. */
  readonly loading: boolean;
  /** The newest data. It stays when a later refresh fails, with `error` set beside it. */
  readonly data: T | null;
  readonly meta: Meta | null;
  /** `message` is the API's own, as a sentence. */
  readonly error: { readonly code: ApiCode | "UNREACHABLE"; readonly message: string } | null;
}

const WAITING: Answer<never> = { loading: true, data: null, meta: null, error: null };
const NOTHING: Answer<never> = { loading: false, data: null, meta: null, error: null };

/** An answer younger than this is used again instead of asked for again. */
const FRESH_MS = 15_000;
const RETRY_AFTER_FAILURE_MS = 30_000;
const KEEP_UNUSED = 20;

interface Entry {
  answer: Answer<unknown>;
  answeredAt: number;
  pending: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  readonly readers: Set<{ readonly notify: () => void; readonly refreshMs: number }>;
}

/** One entry per request, so the header, the footer and a page share one answer and one timer. */
const entries = new Map<string, Entry>();

function entryOf(path: string): Entry {
  let entry = entries.get(path);
  if (!entry) {
    entry = { answer: WAITING, answeredAt: 0, pending: null, timer: undefined, readers: new Set() };
    entries.set(path, entry);
  }
  return entry;
}

function publish(entry: Entry, answer: Answer<unknown>): void {
  entry.answer = answer;
  for (const r of entry.readers) r.notify();
}

function load(path: string): Promise<void> {
  const entry = entryOf(path);
  clearTimeout(entry.timer);
  entry.pending ??= read(path).then((answer) => {
    entry.pending = null;
    entry.answeredAt = Date.now();
    publish(entry, answer.error && entry.answer.data !== null ? { ...entry.answer, error: answer.error } : answer);
    schedule(path);
  });
  return entry.pending;
}

/** Sets the next refresh, if anyone reading wants one and the page can be seen. */
function schedule(path: string): void {
  const entry = entryOf(path);
  clearTimeout(entry.timer);
  const every = Math.min(...[...entry.readers].map((r) => r.refreshMs));
  if (!Number.isFinite(every) || document.hidden || entry.pending) return;
  const wait = entry.answer.error ? Math.max(every, RETRY_AFTER_FAILURE_MS) : every;
  entry.timer = setTimeout(() => void load(path), Math.max(0, entry.answeredAt + wait - Date.now()));
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    for (const path of entries.keys()) schedule(path);
  });
}

function subscribe(path: string, notify: () => void, refreshMs: number): () => void {
  const entry = entryOf(path);
  const reader = { notify, refreshMs };
  entry.readers.add(reader);
  if (Date.now() - entry.answeredAt > FRESH_MS) void load(path);
  else schedule(path);
  return () => {
    entry.readers.delete(reader);
    schedule(path);
    const unused = [...entries].filter(([, e]) => e.readers.size === 0 && !e.pending);
    for (const [old] of unused.slice(0, Math.max(0, unused.length - KEEP_UNUSED))) entries.delete(old);
  };
}

/**
 * Reads one /api route; null reads nothing. With `refreshMs` it asks again
 * that often while the page is visible. `retry` sends exactly the same request.
 */
export function useApi<T>(path: string | null, refreshMs = Infinity): Answer<T> & { readonly retry: () => void } {
  const answer = useSyncExternalStore(
    useCallback((notify) => (path === null ? () => {} : subscribe(path, notify, refreshMs)), [path, refreshMs]),
    () => (path === null ? NOTHING : entryOf(path).answer),
    () => (path === null ? NOTHING : WAITING),
  ) as Answer<T>;
  const retry = useCallback(() => {
    if (path === null) return;
    const entry = entryOf(path);
    if (entry.answer.data === null) publish(entry, WAITING);
    void load(path);
  }, [path]);
  return { ...answer, retry };
}

/** Resolves once `path` has been answered, well or badly. */
export function firstAnswer(path: string): Promise<void> {
  return entryOf(path).answeredAt > 0 ? Promise.resolve() : load(path);
}

/** The host can cut a request off before its answer is complete. Such a request is sent again after each of these. */
const CUT_OFF_PAUSES_MS = [700, 1_500, 3_000, 6_000];

/** Asks once, and again if the answer was cut off, even after a status of 200. An answer of the API's own, good or bad, is final. */
export async function read(path: string, pauses: readonly number[] = CUT_OFF_PAUSES_MS): Promise<Answer<unknown>> {
  const failed = (code: ApiCode | "UNREACHABLE", message: string) => ({ ...NOTHING, error: { code, message } });
  let res: Response;
  try {
    res = await fetch(path);
  } catch {
    return failed("UNREACHABLE", "The server could not be reached. Check your connection.");
  }
  try {
    const body = (await res.json()) as
      | { ok: true; data: unknown; meta: Meta }
      | { ok: false; error: { code: ApiCode; message: string } };
    if (body.ok) return { loading: false, data: body.data, meta: body.meta, error: null };
    return failed(body.error.code, sentence(body.error.message));
  } catch {
    const [pause, ...later] = pauses;
    if ((res.ok || res.status >= 500) && pause !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, pause));
      return read(path, later);
    }
    return failed("UNREACHABLE", `The server did not finish its answer (HTTP ${res.status}). Try again in a moment.`);
  }
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
