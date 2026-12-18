import type { Verdict } from "@kizui/sdk";
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import type { NumWidth } from "./motion.tsx";
import { VERDICTS } from "./verdict.ts";

export function Button({ primary = false, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" {...rest} className={primary ? "btn primary" : "btn"} />;
}

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> {
  readonly label: string;
  readonly hint?: string;
  /** What is wrong and how to fix it. Replaces the hint. */
  readonly error?: string;
  /** For a field that holds a number. */
  readonly figures?: boolean;
}

export function Field({ label, hint, error, figures = false, ...input }: FieldProps) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        {...input}
        id={id}
        className={figures ? "figures" : undefined}
        inputMode={figures ? "decimal" : input.inputMode}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
      />
      {note && (
        <span id={`${id}-note`} className={error ? "note wrong" : "note"}>
          {note}
        </span>
      )}
    </div>
  );
}

export function Select({ label, children, ...select }: Omit<SelectHTMLAttributes<HTMLSelectElement>, "id" | "className"> & { label: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select {...select} id={id}>
        {children}
      </select>
    </div>
  );
}

/** One of a few options, all in view. */
export function Choice<V extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<readonly [value: V, text: string]>;
  value: V;
  onChange: (value: V) => void;
}) {
  const name = useId();
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      <div className="options">
        {options.map(([v, text]) => (
          <label key={v}>
            <input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />
            <span className="btn">{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DataRows({ rows }: { rows: ReadonlyArray<readonly [label: string, value: ReactNode]> }) {
  return (
    <dl className="rows">
      {rows.map(([label, value]) => (
        <div className="row" key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface Column<Row> {
  readonly head: string;
  readonly cell: (row: Row) => ReactNode;
  /** Right-aligned tabular figures, in a cell this many characters wide. Choose the longest text it will ever hold. */
  readonly numeric?: NumWidth;
  /** Makes the heading a button that sorts by this column. */
  readonly onSort?: () => void;
  readonly sorted?: "ascending" | "descending" | undefined;
}

/**
 * The first column names the row. Below 700px each row becomes a stack of
 * labelled values; the roles keep it a table to a screen reader, which the
 * changed display would otherwise undo.
 */
export function Table<Row>({
  caption,
  columns,
  rows,
  rowKey,
}: {
  caption: string;
  columns: ReadonlyArray<Column<Row>>;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
}) {
  const align = (c: Column<Row>) => (c.numeric ? "right" : undefined);
  return (
    <table className="table" role="table">
      <caption>{caption}</caption>
      <thead role="rowgroup">
        <tr role="row">
          {columns.map((c) => (
            <th key={c.head} role="columnheader" scope="col" className={align(c)} aria-sort={c.sorted}>
              {c.onSort ? (
                <button type="button" className="sort" onClick={c.onSort}>
                  {c.head}
                </button>
              ) : (
                c.head
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((row) => (
          <tr key={rowKey(row)} role="row">
            {columns.map((c, i) =>
              i === 0 ? (
                <th key={c.head} role="rowheader" scope="row">
                  {c.cell(row)}
                </th>
              ) : (
                <td key={c.head} role="cell" data-label={c.head} className={c.numeric && `right num-${c.numeric}`}>
                  {c.cell(row)}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** With `href` the whole panel is one link. */
export function Panel({ caption, href, children }: { caption?: string; href?: string; children: ReactNode }) {
  const inside = (
    <>
      {caption && <span className="caption">{caption}</span>}
      {children}
    </>
  );
  return href ? (
    <a className="panel" href={href}>
      {inside}
    </a>
  ) : (
    <div className="panel">{inside}</div>
  );
}

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const { word, sign, className } = VERDICTS[verdict];
  return (
    <span className={`verdict ${className}`}>
      <span className="sign" aria-hidden="true">
        {sign}
      </span>
      {word}
    </span>
  );
}

/** `what` is read out by a screen reader: "Loading spreads". */
export function Loading({ what, caption, rows = 4 }: { what: string; caption?: string; rows?: number }) {
  return (
    <div className="panel" role="status">
      {caption && <span className="caption">{caption}</span>}
      <span className="sr-only">Loading {what}</span>
      <div aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div className="skeleton" key={i} />
        ))}
      </div>
    </div>
  );
}

/** Nothing to show. Say why in one sentence and offer one thing to do. Never a zero. */
export function Empty({ caption, children, action }: { caption?: string; children: string; action: ReactNode }) {
  return (
    <Panel caption={caption}>
      <div className="notice">
        <p>{children}</p>
        {action}
      </div>
    </Panel>
  );
}

/** Something failed. `children` is what actually went wrong; `onRetry` runs the same request again. */
export function Failed({ title, caption, children, onRetry }: { title: string; caption?: string; children: string; onRetry: () => void }) {
  return (
    <div className="panel failed" role="alert">
      {caption && <span className="caption">{caption}</span>}
      <div className="notice">
        <span className="what">{title}</span>
        <p>{children}</p>
        <Button onClick={onRetry}>Try again</Button>
      </div>
    </div>
  );
}
