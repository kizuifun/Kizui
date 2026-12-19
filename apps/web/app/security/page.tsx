import type { Metadata } from "next";
import { Copy } from "../../src/ui/Copy.tsx";
import { Lattice } from "../../src/ui/Lattice.tsx";
import { CONTRACTS, explorerAddress, PRIVY_APP_ID } from "../../src/ui/site.ts";

export const metadata: Metadata = { title: "Security" };

export default function SecurityPage() {
  return (
    <>
      <Lattice />
      <main className="page text">
        <h1>Security</h1>
        <p className="lead">What Kizui can do with your money, what it cannot, and how to check both.</p>

        <h2>What Kizui does not do</h2>
        <ul>
          <li>
            <strong>No custody.</strong> Nobody at Kizui holds your tokens. A swap moves them from your wallet, through the pool and back to your wallet in
            one transaction.
          </li>
          <li>
            <strong>No admin keys.</strong> The router has no owner, no pause switch, no fee setting and no rescue function.
          </li>
          <li>
            <strong>No upgrade path.</strong> There is no proxy. The code that is deployed is the code that stays.
          </li>
          <li>
            <strong>No move without you.</strong> Connecting a wallet shares your address and asks you to sign a message, which costs nothing and lets nobody spend anything. This site never asks for a key or a recovery phrase.
          </li>
        </ul>

        <h2>What happens when you trade</h2>
        <ul>
          <li>Your wallet first asks you to let KizuiRouter spend the token you pay with. The approval is for exactly the amount of that trade, never more.</li>
          <li>The swap is then tried out without sending it. If it would fail, your wallet is not asked to sign it.</li>
          <li>Your wallet asks you again, for the swap itself. If less than the minimum on the page would arrive, the contract undoes the swap and you only pay the gas.</li>
          <li>If you stop between the two, nothing is swapped, but the approval for that amount stays until you use it or remove it in your wallet.</li>
        </ul>

        <h2>What the contract holds to</h2>
        <ul>
          <li>The addresses of WETH, USDG, the swap router and the factory are fixed when the router is deployed.</li>
          <li>The only tokens the router ever holds are the escrow of open orders. An order is one you place yourself, to buy or sell later.</li>
          <li>Escrow leaves in two ways only: a fill, which pays the owner of the order, or a cancel, which refunds the owner in full.</li>
          <li>Anyone may fill an order. The output still goes to its owner, never to whoever filled it.</li>
          <li>Only the owner can cancel, before or after the order expires, and there is no fee for it.</li>
          <li>An order that was filled or cancelled cannot be filled or cancelled again.</li>
          <li>The swap router&apos;s allowance is zero before and after every swap, and exactly the amount being swapped during it, so a swap cannot reach escrow.</li>
          <li>Every swap checks its pool on the Uniswap V3 factory, checks a deadline or an expiry, and checks what the recipient actually received against a minimum above zero.</li>
          <li>A sweep takes at most five buys. If one fails, all of them are undone.</li>
        </ul>

        <h2>Contracts</h2>
        <p>Each link opens the contract on the block explorer, where you can check its code.</p>
        <dl className="addresses">
          {CONTRACTS.map(({ name, address, role }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <span className="address">
                  <a href={explorerAddress(address)}>{address}</a>
                  <Copy text={address} what={`the ${name} address`} />
                </span>
                <span className="dim">{role}</span>
              </dd>
            </div>
          ))}
        </dl>

        <h2>What you still have to trust</h2>
        <ul>
          <li>USDG and WETH are contracts that their own operators can upgrade. Kizui has no say in that.</li>
          <li>Each stock token is issued by someone else. Kizui checks that it behaves like a tokenized stock, not who stands behind it.</li>
          <li>Wall Street prices come from an outside provider and can be late. Every figure shows when its price was set.</li>
          {PRIVY_APP_ID !== null && (
            <li>If you sign in with Google or by email, your wallet is made and kept by Privy, an outside company. Kizui never sees its key. You can export the key from the wallet window at any time.</li>
          )}
          <li>KizuiRouter has been tested against a copy of the live chain. No outside audit of it has been published.</li>
        </ul>
      </main>
    </>
  );
}
