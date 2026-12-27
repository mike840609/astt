import { describe, expect, it } from "vitest";
import { accountChanges } from "@/components/dashboard/account-changes";

const account = (id: string, type: "ASSET" | "LIABILITY", totalValueInBaseCurrency: number) => ({
  id,
  type,
  totalValueInBaseCurrency,
});

describe("accountChanges", () => {
  it("shows no change at all when the history is shorter than the period", () => {
    expect(accountChanges([account("a", "ASSET", 10)], null)).toBeNull();
  });

  it("counts a growing debt as a decrease and a repaid one as an increase", () => {
    const accounts = [account("grew", "LIABILITY", 150), account("repaid", "LIABILITY", 40)];
    expect(accountChanges(accounts, { grew: 100, repaid: 100 })).toEqual({ grew: -50, repaid: 60 });
  });

  it("counts an account opened during the period in full, so the rows add up", () => {
    const accounts = [account("old", "ASSET", 120.1), account("new", "ASSET", 30)];
    expect(accountChanges(accounts, { old: 100 })).toEqual({ old: 20.1, new: 30 });
  });

  it("never returns a negative zero for an unchanged debt", () => {
    const changes = accountChanges([account("card", "LIABILITY", 5)], { card: 5 });
    expect(Object.is(changes?.card, 0)).toBe(true);
  });
});
