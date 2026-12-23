export const ACCOUNT_TYPES = ["ASSET", "LIABILITY"] as const;

export const ACCOUNT_CATEGORIES = [
  "BANK",
  "BROKERAGE",
  "CRYPTO_WALLET",
  "PROPERTY",
  "VEHICLE",
  "CREDIT_CARD",
  "LOAN",
  "MORTGAGE",
  "OTHER",
] as const;

type AccountType = (typeof ACCOUNT_TYPES)[number];
type AccountCategory = (typeof ACCOUNT_CATEGORIES)[number];

/** Which categories an account of each type can have; the first is the default. */
export const CATEGORIES_BY_TYPE: Record<AccountType, readonly AccountCategory[]> = {
  ASSET: ["BANK", "BROKERAGE", "CRYPTO_WALLET", "PROPERTY", "VEHICLE", "OTHER"],
  LIABILITY: ["CREDIT_CARD", "LOAN", "MORTGAGE", "OTHER"],
};

export function isCategoryOfType(category: string, type: AccountType): boolean {
  return CATEGORIES_BY_TYPE[type].some((c) => c === category);
}

export const HOLDING_ASSET_TYPES = [
  "STOCK",
  "ETF",
  "CRYPTO",
  "MUTUAL_FUND",
  "BOND",
  "OPTION",
  "OTHER",
] as const;

export const OPTION_TYPES = ["CALL", "PUT"] as const;

export const HOLDING_TRANSACTION_TYPES = ["BUY", "SELL", "EDIT"] as const;

export const CASH_TRANSACTION_TYPES = ["DEPOSIT", "WITHDRAWAL", "EDIT"] as const;

export const RECURRING_FREQUENCIES = [
  "WEEKLY",
  "BIWEEKLY",
  "MONTHLY",
  "QUARTERLY",
  "ANNUAL",
] as const;

export const GOAL_SCOPES = ["NET_WORTH", "ASSETS_ONLY", "CATEGORY", "ACCOUNT"] as const;
