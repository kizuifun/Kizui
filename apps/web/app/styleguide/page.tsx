import { formatFixed, type Verdict } from "@kizui/sdk";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Button, DataRows, Empty, Field, Loading, Panel, Table, VerdictBadge, type Column } from "../../src/ui/components.tsx";
import { Kinetic, Reveal } from "../../src/ui/motion.tsx";
import { FailedDemo, LatticeDemo, NumberDemo, RequestDemo, type SampleFrame } from "./demos.tsx";
import "./styleguide.css";

export const metadata: Metadata = {
  title: "Styleguide",
  robots: { index: false, follow: false },
};

const usd = (cents: bigint) => formatFixed(cents, 2, { prefix: "$", padFraction: true });
const signedUsd = (cents: bigint) => formatFixed(cents, 2, { prefix: "$", padFraction: true, signed: true });
const bps = (n: bigint) => formatFixed(n, 0, { signed: true, suffix: " bps" });

/** Made up, and named so that nobody takes one for a stock. Prices in cents. */
interface Sample {
  readonly name: string;
  readonly wall: bigint | null;
  readonly net: bigint;
  readonly spread: bigint | null;
  readonly trip: bigint | null;
  readonly verdict: Verdict;
}
const SAMPLES: readonly Sample[] = [
  { name: "Sample A", wall: 10_000n, net: 9_940n, spread: -60n, trip: 412n, verdict: "PROFITABLE" },
  { name: "Sample B", wall: 25_000n, net: 24_975n, spread: -10n, trip: -138n, verdict: "MARGINAL" },
  { name: "Sample C", wall: 100_000n, net: 101_250n, spread: 125n, trip: -2_906n, verdict: "NOT_PROFITABLE" },
  { name: "Sample D", wall: null, net: 4_210n, spread: null, trip: null, verdict: "UNPRICED" },
];

const NONE = <span className="dim">no price</span>;
const COLUMNS: ReadonlyArray<Column<Sample>> = [
  { head: "Stock", cell: (s) => s.name },
  { head: "Wall Street", numeric: 10, cell: (s) => (s.wall === null ? NONE : usd(s.wall)) },
  { head: "Net price", numeric: 10, cell: (s) => usd(s.net) },
  { head: "Net spread", numeric: 10, cell: (s) => (s.spread === null ? NONE : bps(s.spread)) },
  { head: "Round trip", numeric: 10, cell: (s) => (s.trip === null ? NONE : signedUsd(s.trip)) },
  { head: "Verdict", cell: (s) => <VerdictBadge verdict={s.verdict} /> },
];

const frame = (cents: bigint, spread: bigint): SampleFrame => ({
  price: { value: cents, text: usd(cents) },
  spread: { value: spread, text: bps(spread) },
});
const FRAMES = [frame(9_999n, -1n), frame(10_000n, 0n), frame(10_125n, 125n), frame(9_840n, -160n)];

const SWATCHES = [
  ["bg", "--bg"],
  ["panel-1", "--panel"],
  ["panel-2", "--panel-2"],
  ["forest", "--forest"],
  ["forest-soft", "--forest-soft"],
  ["on-forest", "--on-forest"],
  ["ink", "--ink"],
  ["ink-dim", "--ink-dim"],
  ["ink-faint", "--ink-faint"],
  ["rule", "--line"],
  ["accent", "--accent"],
  ["good", "--good"],
  ["bad", "--bad"],
  ["warn", "--warn"],
] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="specimen">{children}</div>
    </section>
  );
}

export default function Styleguide() {
  return (
    <main className="guide">
      <span className="wordmark">Kizui</span>
      <header>
        <Kinetic text="Every part of Kizui, in every state" />
        <p className="dim">Everything on this page is sample content, apart from the one live request near the end.</p>
      </header>

      <Section title="Lattice">
        <LatticeDemo />
      </Section>

      <Section title="Colour">
        <ul className="swatches">
          {SWATCHES.map(([name, token]) => (
            <li key={name} className={`swatch ${name}`}>
              {token}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Type">
        <p className="type-display">Inter, large and tight, for headlines</p>
        <p>Inter for everything people read: labels, sentences, the names of things.</p>
        <p className="type-mono">0123456789 $1,234.56 −60 bps</p>
      </Section>

      <Section title="Verdicts">
        <div className="line">
          <VerdictBadge verdict="PROFITABLE" />
          <VerdictBadge verdict="MARGINAL" />
          <VerdictBadge verdict="NOT_PROFITABLE" />
          <VerdictBadge verdict="UNPRICED" />
        </div>
      </Section>

      <Section title="Buttons">
        <div className="line">
          <Button primary>Primary</Button>
          <Button>Default</Button>
          <Button primary disabled>
            Primary, off
          </Button>
          <Button disabled>Default, off</Button>
        </div>
      </Section>

      <Section title="Fields">
        <div className="two">
          <Field label="Stock" placeholder="Ticker or name" />
          <Field label="Size in US dollars" figures defaultValue="2500" hint="From 10 to 500,000" />
          <Field label="Size in US dollars" figures defaultValue="5" error="The smallest size is 10 dollars. Enter 10 or more." />
          <Field label="Slippage in basis points" figures defaultValue="50" disabled />
        </div>
      </Section>

      <Section title="Panels and data rows">
        <div className="two">
          <Panel caption="Sample C">
            <DataRows
              rows={[
                ["Wall Street", usd(100_000n)],
                ["Net price", usd(101_250n)],
                ["Verdict", <VerdictBadge key="v" verdict="NOT_PROFITABLE" />],
              ]}
            />
          </Panel>
          <Panel href="#table">
            <h3>A panel can be a link</h3>
            <p className="dim">The whole surface is the target. This one goes to the table.</p>
          </Panel>
          <Panel caption="Outer">
            <Panel caption="Nested">A panel inside a panel sits one shade higher.</Panel>
          </Panel>
        </div>
      </Section>

      <Section title="Live numbers">
        <NumberDemo frames={FRAMES} />
      </Section>

      <Section title="Table">
        <div id="table">
          <Panel>
            <Table caption="Sample rows, not real prices" columns={COLUMNS} rows={SAMPLES} rowKey={(s) => s.name} />
          </Panel>
        </div>
      </Section>

      <Section title="Loading, empty, error">
        <div className="two">
          <Loading caption="Loading" what="sample rows" />
          <Empty caption="Empty" action={<Button>See all stocks</Button>}>
            No snapshots have been taken of this stock yet, so there is no history to show.
          </Empty>
          <FailedDemo />
          <RequestDemo />
        </div>
      </Section>

      <Section title="Reveal">
        <div className="two">
          {["First", "Second", "Third", "Fourth"].map((name) => (
            <Reveal key={name}>
              <Panel>{name} to arrive, once, when it scrolls into view.</Panel>
            </Reveal>
          ))}
        </div>
      </Section>
    </main>
  );
}
