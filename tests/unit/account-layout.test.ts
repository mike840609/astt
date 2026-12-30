import { describe, expect, it } from "vitest";
import {
  acceptsPurchases,
  accountPrimaryAction,
  liabilityShare,
  showsHoldings,
} from "@/lib/account-layout";

const account = (
  category: string,
  { type = "ASSET", quantities = [] }: { type?: string; quantities?: number[] } = {},
) => ({ category, type, holdings: quantities.map((quantity) => ({ quantity })) });

describe("acceptsPurchases", () => {
  it.each([
    ["BROKERAGE", true],
    ["CRYPTO_WALLET", true],
    ["OTHER", true],
    ["BANK", false],
    ["PROPERTY", false],
    ["VEHICLE", false],
  ])("%s: %s", (category, expected) => {
    expect(acceptsPurchases({ type: "ASSET", category })).toBe(expected);
    expect(acceptsPurchases({ type: "LIABILITY", category })).toBe(false);
  });
});

describe("showsHoldings", () => {
  it("shows an empty holdings area only where positions belong", () => {
    expect(showsHoldings(account("BROKERAGE"))).toBe(true);
    expect(showsHoldings(account("CRYPTO_WALLET"))).toBe(true);
    for (const category of ["BANK", "PROPERTY", "VEHICLE", "OTHER"]) {
      expect(showsHoldings(account(category)), category).toBe(false);
    }
  });

  it("never offers holdings on a liability, whatever its category", () => {
    expect(showsHoldings(account("CREDIT_CARD", { type: "LIABILITY" }))).toBe(false);
    expect(showsHoldings(account("BROKERAGE", { type: "LIABILITY" }))).toBe(false);
  });

  it("does not hide holdings that exist", () => {
    expect(showsHoldings(account("OTHER", { quantities: [3] }))).toBe(true);
    expect(showsHoldings(account("LOAN", { type: "LIABILITY", quantities: [1] }))).toBe(true);
    // A sold-out position keeps its row with quantity 0.
    expect(showsHoldings(account("BANK", { quantities: [0] }))).toBe(false);
  });
});

describe("accountPrimaryAction", () => {
  it.each([
    ["BROKERAGE", "ASSET", "holding"],
    ["CRYPTO_WALLET", "ASSET", "holding"],
    ["BANK", "ASSET", "cash"],
    ["OTHER", "ASSET", "cash"],
    ["PROPERTY", "ASSET", "balance"],
    ["VEHICLE", "ASSET", "balance"],
    ["CREDIT_CARD", "LIABILITY", "cash"],
    ["MORTGAGE", "LIABILITY", "cash"],
  ])("%s %s -> %s", (category, type, action) => {
    expect(accountPrimaryAction(account(category, { type }))).toBe(action);
  });
});

describe("liabilityShare", () => {
  const summary = (values: [string, string, number][], unresolvedRatePairs?: string[]) => ({
    accounts: values.map(([id, type, totalValueInBaseCurrency]) => ({
      id,
      type,
      totalValueInBaseCurrency,
    })),
    unresolvedRatePairs,
  });

  it("compares what is owed with all liabilities, not with assets", () => {
    const all = summary([
      ["card", "LIABILITY", 30],
      ["loan", "LIABILITY", 90],
      ["bank", "ASSET", 500],
    ]);
    expect(liabilityShare(all, "card")).toBe(25);
    expect(liabilityShare(all, "bank")).toBeNull();
  });

  it("leaves an overpaid card out of the total", () => {
    const all = summary([
      ["card", "LIABILITY", -20],
      ["loan", "LIABILITY", 80],
    ]);
    expect(liabilityShare(all, "loan")).toBe(100);
    expect(liabilityShare(all, "card")).toBeNull();
  });

  it("has no share without an exchange rate or for an archived account", () => {
    expect(liabilityShare(summary([["card", "LIABILITY", 30]], ["XYZ_TWD"]), "card")).toBeNull();
    expect(liabilityShare(summary([["loan", "LIABILITY", 30]]), "card")).toBeNull();
  });
});
