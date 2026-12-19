import type { Metadata } from "next";
import Link from "next/link";
import { Panel } from "../../src/ui/components.tsx";
import { Lattice } from "../../src/ui/Lattice.tsx";
import { Chevron } from "../../src/ui/Mark.tsx";
import { Meet } from "../../src/ui/Meet.tsx";
import { Reveal } from "../../src/ui/motion.tsx";

export const metadata: Metadata = { title: "About" };

const COSTS = [
  ["Pool fee", "Every pool takes its cut of a swap. It is already inside the quote, because the quote is a real call to the pool."],
  ["Price impact", "A larger order moves the price against itself. Each pool is quoted at exactly the size you trade."],
  ["Gas", "The chain charges for the swap too. That is added on top before anything is compared."],
] as const;

const LIMITS = [
  ["No custody", "Nobody at Kizui holds your tokens. They move only when you confirm it in your own wallet, and the site never asks for a key."],
  ["No admin keys", "The router has no owner, no pause switch, no fee setting and no rescue function."],
  ["No upgrade path", "There is no proxy. The code that is deployed is the code that stays."],
  ["No guesses", "When a price cannot be read, the page says so. It never shows a zero in its place."],
] as const;

const DOORS = [
  ["/desk", "Desk", "Pick a stock and a size, and compare every pool that trades it."],
  ["/dislocations", "Dislocations", "How far every stock on the chain is from Wall Street, after every cost."],
  ["/history", "History", "How the spread of one stock has moved, from stored snapshots."],
  ["/mcp", "MCP", "The same data for programs and agents, with no key."],
] as const;

export default function AboutPage() {
  return (
    <>
      <Lattice still />
      <main className="about">
        <div className="opening">
          <h1>
            <span className="rise">One stock.</span> <span className="shiny">Two prices.</span>
          </h1>
          <p className="lead rise">Kizui compares what a tokenized stock costs on Robinhood Chain with its price on Wall Street, after every fee.</p>
          <div className="line rise">
            <Link href="/dislocations" className="btn primary">
              See the spreads
              <Chevron />
            </Link>
            <Link href="/docs" className="btn">
              Read the docs
            </Link>
          </div>
          <Meet />
        </div>

        <section>
          <div className="beside">
            <div>
              <h2>What comes off first</h2>
              <p>A gap between two prices is only worth something if it survives the cost of reaching it.</p>
              <pre className="formula">
                <code>
                  {"net price = (size in USD + gas in USD) / shares received\nnet spread = (net price - Wall Street) / Wall Street, in basis points"}
                </code>
              </pre>
            </div>
            <Reveal>
              <div className="glass costs">
                {COSTS.map(([name, text]) => (
                  <Panel key={name}>
                    <h3>{name}</h3>
                    <p>{text}</p>
                  </Panel>
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        <section>
          <h2>What Kizui does not do</h2>
          <p>
            These limits are in the code, not in a promise. The <Link href="/security">security page</Link> has the full list and the addresses.
          </p>
          <div className="cards two">
            {LIMITS.map(([name, text]) => (
              <Reveal key={name}>
                <div className="glass">
                  <h3>{name}</h3>
                  <p>{text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        <section>
          <h2>Where to look</h2>
          <div className="cards two">
            {DOORS.map(([href, name, text]) => (
              <Reveal key={href}>
                <Link href={href} className="panel">
                  <h3>{name}</h3>
                  <p>{text}</p>
                </Link>
              </Reveal>
            ))}
          </div>
        </section>
      </main>
    </>
  );
}
