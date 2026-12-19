import type { ReactNode } from "react";

/** A window like those on a desktop. Every tool on the site sits in one. `flush` leaves the inside to its content. */
export function Window({ title, flush = false, children }: { title: string; flush?: boolean; children: ReactNode }) {
  return (
    <div className="window">
      <div className="titlebar" aria-hidden="true">
        <i />
        <i />
        <i />
        <span>{title}</span>
      </div>
      {flush ? children : <div className="window-body">{children}</div>}
    </div>
  );
}
