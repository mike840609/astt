import { it, expect } from "vitest";
import { consumeAction } from "@/components/accounts/use-quick-action";
import { eligibleAccounts } from "@/components/dashboard/quick-actions";
it("consumes an intended form once while preserving unrelated filters", () => {
  const url = new URL("https://example.com/accounts?archived=1&quick=holding#list");
  expect(consumeAction(url, "account")).toBe(false);
  expect(consumeAction(url, "holding")).toBe(true);
  expect(consumeAction(url, "holding")).toBe(false);
  expect(url.search + url.hash).toBe("?archived=1#list");
});
it("offers purchases only in accounts that can hold investments", () => {
  const accounts = [
    { id: "a", name: "A", category: "BANK", type: "ASSET", currency: "USD" },
    { id: "b", name: "B", category: "BROKERAGE", type: "ASSET", currency: "USD" },
    { id: "c", name: "C", category: "BROKERAGE", type: "LIABILITY", currency: "USD" },
    { id: "d", name: "D", category: "PROPERTY", type: "ASSET", currency: "USD" },
    { id: "e", name: "E", category: "VEHICLE", type: "ASSET", currency: "USD" },
    { id: "f", name: "F", category: "OTHER", type: "ASSET", currency: "USD" },
  ] as const;
  expect(eligibleAccounts([...accounts], "buy")).toEqual([accounts[1], accounts[5]]);
  expect(eligibleAccounts([...accounts], "cash")).toEqual(accounts);
  expect(eligibleAccounts([...accounts], "balance")).toEqual(accounts);
});
