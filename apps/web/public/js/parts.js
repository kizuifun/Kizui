import { h } from "./dom.js";
import { count, newYork } from "./format.js";
import { LOGOS } from "./logos.js";
import { VERDICTS } from "./verdict.js";

/**
 * @import { Verdict } from "@kizui/sdk/types.js"
 * @import { Answer } from "./api.js"
 * @import { Child } from "./dom.js"
 */

/* The parts every page is made of. The markup is the same as in pages/*.html. */

/** @param {string} why */
export const none = (why) => h("span", { class: "dim" }, why);

/**
 * @param {Child} text
 * @param {Record<string, unknown>} [props] `primary` for the one that matters most.
 */
export function button(text, { primary = false, ...props } = {}) {
  return h("button", { type: "button", class: primary ? "btn primary" : "btn", ...props }, text);
}

/**
 * @param {object} field
 * @param {string} field.id
 * @param {string} field.label
 * @param {string} field.value
 * @param {(value:string) => void} field.onInput
 * @param {string} [field.hint]
 * @param {string} [field.error] What is wrong and how to fix it. Replaces the hint.
 * @param {boolean} [field.figures] For a field that holds a number.
 * @param {Record<string, unknown>} [field.props]
 */
export function field({ id, label, value, onInput, hint, error, figures = false, props }) {
  const note = error ?? hint;
  return h(
    "div",
    { class: "field" },
    h("label", { for: id }, label),
    h("input", {
      id,
      class: figures ? "figures" : null,
      inputmode: figures ? "decimal" : null,
      "aria-invalid": error ? "true" : null,
      "aria-describedby": note ? `${id}-note` : null,
      value,
      oninput: (e) => onInput(e.currentTarget.value),
      ...props,
    }),
    note && h("span", { id: `${id}-note`, class: error ? "note wrong" : "note" }, note),
  );
}

/**
 * @param {object} select
 * @param {string} select.id
 * @param {string} select.label
 * @param {string} select.value
 * @param {Array<{ value:string, text:string, disabled?:boolean }>} select.options
 * @param {(value:string) => void} select.onChange
 * @param {boolean} [select.disabled]
 */
export function select({ id, label, value, options, onChange, disabled = false }) {
  return h(
    "div",
    { class: "field" },
    h("label", { for: id }, label),
    h(
      "select",
      { id, disabled, value, onchange: (e) => onChange(e.currentTarget.value) },
      options.map((o) => h("option", { value: o.value, disabled: o.disabled }, o.text)),
    ),
  );
}

/**
 * The options for choosing a stock, and what to say before the list is in.
 * @param {string | null} symbol
 * @param {string[] | null} symbols
 * @param {string} otherwise Shown while nothing is chosen.
 */
export const stockOptions = (symbol, symbols, otherwise) => [
  ...(symbol === null ? [{ value: "", text: otherwise }] : symbols?.includes(symbol) ? [] : [{ value: symbol, text: symbol }]),
  ...(symbols ?? []).map((s) => ({ value: s, text: s })),
];

/**
 * One of a few options, all in view.
 * @param {object} choice
 * @param {string} choice.id
 * @param {string} choice.label
 * @param {Array<[value:string, text:string]>} choice.options
 * @param {string} choice.value
 * @param {(value:string) => void} choice.onChange
 */
export const choice = ({ id, label, options, value, onChange }) =>
  h(
    "fieldset",
    { class: "choice" },
    h("legend", null, label),
    h(
      "div",
      { class: "options" },
      options.map(([v, text]) =>
        h("label", { key: v }, h("input", { type: "radio", name: id, checked: v === value, onchange: () => onChange(v) }), h("span", { class: "btn" }, text)),
      ),
    ),
  );

/** @param {Array<[label:string, value:Child]>} rows */
export const dataRows = (rows) =>
  h(
    "dl",
    { class: "rows" },
    rows.map(([label, value]) => h("div", { class: "row", key: label }, h("dt", null, label), h("dd", null, value))),
  );

/**
 * @template Row
 * @typedef {object} Column
 * @property {string} head
 * @property {(row:Row) => Child} cell
 * @property {6 | 8 | 10 | 12 | 16} [numeric] Right-aligned tabular figures, in a cell this many characters wide. Choose the longest text it will ever hold.
 * @property {() => void} [onSort] Makes the heading a button that sorts by this column.
 * @property {"ascending" | "descending" | null} [sorted]
 */

/**
 * The first column names the row. Below 768px each row becomes a stack of
 * labelled values; the roles keep it a table to a screen reader, which the
 * changed display would otherwise undo.
 * @template Row
 * @param {object} given
 * @param {string} given.caption
 * @param {Column<Row>[]} given.columns
 * @param {Row[]} given.rows
 * @param {(row:Row) => string} given.keyOf
 */
export function table({ caption, columns, rows, keyOf }) {
  return h(
    "table",
    { class: "table", role: "table" },
    h("caption", null, caption),
    h(
      "thead",
      { role: "rowgroup" },
      h(
        "tr",
        { role: "row" },
        columns.map((c) =>
          h(
            "th",
            { role: "columnheader", scope: "col", class: c.numeric ? "right" : null, "aria-sort": c.sorted },
            c.onSort ? h("button", { type: "button", class: "sort", onclick: c.onSort }, c.head) : c.head,
          ),
        ),
      ),
    ),
    h(
      "tbody",
      { role: "rowgroup" },
      rows.map((row) =>
        h(
          "tr",
          { role: "row", key: keyOf(row) },
          columns.map((c, i) =>
            i === 0
              ? h("th", { role: "rowheader", scope: "row" }, c.cell(row))
              : h("td", { role: "cell", "data-label": c.head, class: c.numeric ? `right num-${c.numeric}` : null }, c.cell(row)),
          ),
        ),
      ),
    ),
  );
}

/** @param {string} text */
const captionOf = (text) => h("span", { class: "caption" }, text);

/**
 * @param {string | null} caption
 * @param {...Child} children
 */
export const panel = (caption, ...children) => h("div", { class: "panel" }, caption && captionOf(caption), children);

/** @param {Verdict} verdict */
export function verdictBadge(verdict) {
  const { word, sign, className } = VERDICTS[verdict];
  return h("span", { class: `verdict ${className}` }, h("span", { class: "sign", "aria-hidden": "true" }, sign), word);
}

/**
 * @param {string} what Read out by a screen reader: "Loading spreads".
 * @param {number} [rows]
 * @param {string} [caption]
 */
export const loading = (what, rows = 4, caption) =>
  h(
    "div",
    { class: "panel", role: "status", key: "loading" },
    caption && captionOf(caption),
    h("span", { class: "sr-only" }, `Loading ${what}`),
    h(
      "div",
      { "aria-hidden": "true" },
      Array.from({ length: rows }, () => h("div", { class: "skeleton" })),
    ),
  );

/**
 * Nothing to show. Say why in one sentence and offer one thing to do. Never a zero.
 * @param {string} why
 * @param {Child} action
 * @param {string} [caption]
 */
export const empty = (why, action, caption) =>
  h("div", { class: "panel", key: "empty" }, caption && captionOf(caption), h("div", { class: "notice" }, h("p", null, why), action));

/**
 * Something failed.
 * @param {string} title
 * @param {string} why What actually went wrong.
 * @param {() => void} onRetry Runs the same request again.
 * @param {string} [caption]
 */
export const failed = (title, why, onRetry, caption) =>
  h(
    "div",
    { class: "panel failed", role: "alert", key: "failed" },
    caption && captionOf(caption),
    h("div", { class: "notice" }, h("span", { class: "what" }, title), h("p", null, why), button("Try again", { onclick: onRetry })),
  );

/**
 * Read beside the ticker or the name it stands for, so it has no text of its own.
 * @param {string | null} src
 * @param {string} name
 */
const tile = (src, name) =>
  h(
    "span",
    { class: "stock-logo", "aria-hidden": "true" },
    src ? h("img", { src, alt: "", width: 96, height: 96, decoding: "async", draggable: "false" }) : name.charAt(0),
  );

/**
 * A stock's own logo. `copy` is a token that only shares the ticker of a real one: it must not wear its logo.
 * @param {string} symbol
 * @param {boolean} [copy]
 */
export const stockLogo = (symbol, copy = false) => tile(!copy && LOGOS.has(symbol) ? `/stocks/${symbol}.webp` : null, symbol);

/** @param {"ETH" | "USDG"} token */
export const tokenLogo = (token) => tile(`/tokens/${token}.webp`, token);

export const SESSION = { PRE_MARKET: "before the open", REGULAR: "market open", AFTER_HOURS: "after hours", CLOSED: "market closed" };

/**
 * Where the figures above it came from and how old they are. Every figure on the site has one nearby.
 * @param {Answer<unknown>} answer
 */
export function asOf({ meta, error }) {
  if (meta?.blockNumber == null) return null;
  return h(
    "p",
    { class: "as-of" },
    h(
      "span",
      null,
      `${meta.takenAt ? `Snapshot of ${newYork(meta.takenAt)} New York: block` : "Block"} ${count(meta.blockNumber)}${meta.rpc ? `, read from ${meta.rpc}` : ""}.`,
    ),
    " ",
    meta.equityAt &&
      meta.equitySession &&
      h("span", null, `Wall Street prices from ${meta.equitySource}, ${newYork(meta.equityAt)} New York, ${SESSION[meta.equitySession]}.`),
    " ",
    error && h("span", { class: "stale" }, `The last refresh failed, so these are older figures. ${error.message}`),
  );
}

/**
 * Takes a stock to the desk, where the wallet is asked. Nothing is sent from here.
 * @param {string} symbol
 */
export function tradeLinks(symbol) {
  const desk = (side) => `/desk?${new URLSearchParams({ symbol, side })}`;
  return h(
    "div",
    { class: "line" },
    h("a", { class: "btn primary", href: desk("buy") }, `Buy ${symbol}`),
    h("a", { class: "btn", href: desk("sell") }, `Sell ${symbol}`),
    h("a", { class: "btn", href: `/history/${encodeURIComponent(symbol)}` }, "See history"),
  );
}
