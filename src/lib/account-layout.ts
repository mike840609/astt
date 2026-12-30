interface LayoutAccount {
  type: string;
  category: string;
  holdings: readonly { quantity: number }[];
}

/** Holdings belong to brokerage and crypto accounts; never hide ones that exist elsewhere. */
export function showsHoldings({ type, category, holdings }: LayoutAccount): boolean {
  return (
    (type === "ASSET" && (category === "BROKERAGE" || category === "CRYPTO_WALLET")) ||
    holdings.some((holding) => holding.quantity !== 0)
  );
}

/** Accounts to buy into. OTHER may get its first holding this way; a house or a car never does. */
export function acceptsPurchases({ type, category }: Pick<LayoutAccount, "type" | "category">) {
  return (
    type === "ASSET" &&
    (category === "BROKERAGE" || category === "CRYPTO_WALLET" || category === "OTHER")
  );
}

/** What the main button and the "n" key do on an account page. */
export function accountPrimaryAction(account: LayoutAccount): "holding" | "cash" | "balance" {
  if (account.type === "LIABILITY") return "cash";
  if (showsHoldings(account)) return "holding";
  return account.category === "PROPERTY" || account.category === "VEHICLE" ? "balance" : "cash";
}

/** Percent of all debt owed on one account; null when it owes nothing or can't be compared. */
export function liabilityShare(
  summary: {
    accounts: readonly { id: string; type: string; totalValueInBaseCurrency: number }[];
    unresolvedRatePairs?: readonly string[];
  },
  accountId: string,
): number | null {
  if (summary.unresolvedRatePairs?.length) return null;
  // An overpaid card has a negative balance and is no debt.
  const debts = summary.accounts.filter(
    (account) => account.type === "LIABILITY" && account.totalValueInBaseCurrency > 0,
  );
  const owed = debts.find((account) => account.id === accountId)?.totalValueInBaseCurrency;
  if (owed === undefined) return null;
  return (owed / debts.reduce((sum, debt) => sum + debt.totalValueInBaseCurrency, 0)) * 100;
}
