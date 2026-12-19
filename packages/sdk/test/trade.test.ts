import { describe, expect, it } from "vitest";
import { hexToString } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { isRejection, parseRouterCall, signIn, switchToRobinhoodChain, TradeError, type WalletProvider } from "../src/trade.js";

const STOCK = "0xbbB6c29bCc3a1028A2B54310DF73F4F7A3bcB373";
const call = (args: string[], name = "buyStock") => ({ signature: `${name}(address,uint24,uint256,uint256,uint256)`, args });

describe("parseRouterCall", () => {
  it("reads back exactly what the API sent", () => {
    expect(parseRouterCall(call([STOCK, "500", "100000000", "641642396790831508", "1797665811"]))).toEqual({
      functionName: "buyStock",
      args: [STOCK, 500, 100000000n, 641642396790831508n, 1797665811n],
    });
  });

  it.each([
    ["an order instead of a swap", call([STOCK, "500", "1", "1", "1"], "createBuyDipOrder")],
    ["a swap with no minimum", call([STOCK, "500", "1", "0", "1"])],
    ["a swap of nothing", call([STOCK, "500", "0", "1", "1"])],
    ["a broken address", call(["0x12", "500", "1", "1", "1"])],
    ["an unknown fee tier", call([STOCK, "501", "1", "1", "1"])],
    ["a negative amount", call([STOCK, "500", "-1", "1", "1"])],
    ["a missing argument", call([STOCK, "500", "1", "1"])],
  ])("refuses %s", (_, bad) => {
    expect(() => parseRouterCall(bad)).toThrow(TradeError);
  });
});

/** A wallet that starts on `chain` and knows the chains in `known`. */
function wallet(chain: number, known: number[], refuse: string[] = []) {
  const asked: string[] = [];
  const provider: WalletProvider = {
    async request({ method, params }) {
      asked.push(method);
      if (refuse.includes(method)) throw Object.assign(new Error("no"), { code: 4001 });
      if (method === "eth_chainId") return `0x${chain.toString(16)}`;
      const id = Number((params as [{ chainId: string }])[0].chainId);
      if (method === "wallet_addEthereumChain") known.push(id);
      else if (!known.includes(id)) throw Object.assign(new Error("unknown chain"), { code: 4902 });
      else chain = id;
      return null;
    },
  };
  return { provider, asked, on: () => chain };
}

describe("switchToRobinhoodChain", () => {
  it("asks for nothing when the wallet is there already", async () => {
    const w = wallet(4663, [4663]);
    await switchToRobinhoodChain(w.provider);
    expect(w.asked).toEqual(["eth_chainId"]);
  });

  it("adds the chain when the wallet does not know it, and moves to it", async () => {
    const w = wallet(1, [1]);
    await switchToRobinhoodChain(w.provider);
    expect(w.on()).toBe(4663);
  });

  it("stops when the owner declines, without asking a second way", async () => {
    const w = wallet(1, [1, 4663], ["wallet_switchEthereumChain"]);
    await expect(switchToRobinhoodChain(w.provider)).rejects.toMatchObject({ code: "REJECTED" });
    expect(w.asked).not.toContain("wallet_addEthereumChain");
  });
});

describe("signIn", () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const asks = { account: owner.address, origin: "https://kizui.fun", statement: "Connect.", expiresAt: new Date(Date.now() + 60_000) };
  /** Signs with `signer`, or declines for null. Reads nothing from a chain. */
  const signing = (signer: typeof owner | null) => {
    const signed: string[] = [];
    const provider: WalletProvider = {
      async request({ method, params }) {
        if (method !== "personal_sign") throw new Error("no chain here");
        if (!signer) throw Object.assign(new Error("no"), { code: 4001 });
        const raw = (params as [`0x${string}`])[0];
        signed.push(hexToString(raw));
        return signer.signMessage({ message: { raw } });
      },
    };
    return { provider, signed };
  };

  it("names the site, the account and the chain, and is different every time", async () => {
    const { provider, signed } = signing(owner);
    await signIn({ provider, ...asks });
    await signIn({ provider, ...asks });
    expect(signed[0]).toContain("kizui.fun wants you to sign in");
    expect(signed[0]).toContain(owner.address);
    expect(signed[0]).toContain("Chain ID: 4663");
    expect(signed[0]).not.toBe(signed[1]);
  });

  it("stops when the owner declines", async () => {
    await expect(signIn({ provider: signing(null).provider, ...asks })).rejects.toMatchObject({ code: "REJECTED" });
  });

  it("refuses a signature from another account", async () => {
    await expect(signIn({ provider: signing(other).provider, ...asks })).rejects.toMatchObject({ code: "WALLET" });
  });
});

describe("isRejection", () => {
  it("finds the code inside a chain of causes", () => {
    expect(isRejection({ cause: { cause: { code: 4001 } } })).toBe(true);
    expect(isRejection({ cause: { code: -32000 } })).toBe(false);
    expect(isRejection(null)).toBe(false);
  });
});
