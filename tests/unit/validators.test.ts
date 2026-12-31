import { describe, it, expect } from "vitest";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import {
  createAccountSchema,
  createHoldingSchema,
  updateAccountSchema,
  updateHoldingSchema,
  updateTransactionSchema,
  createCashTransactionSchema,
  updateCashTransactionSchema,
  createRecurringCashTransactionSchema,
  createRecurringInvestmentSchema,
  createGoalSchema,
  createStockWatchItemSchema,
  updateStockWatchItemSchema,
  updateSnapshotAnnotationSchema,
  dataImportSchema,
  deleteAccountsSchema,
  snapshotsQuerySchema,
  updateSettingsSchema,
  calendarEntryInputSchema,
} from "@/lib/validators";

// Locks in the E6 validator hardening (positive quantities, immutable
// assetType, per-type transaction unions, OCC option shape, ISO datetimes).

describe("updateAccountSchema", () => {
  it("accepts a bounded manual balance edit note", () => {
    const result = updateAccountSchema.safeParse({ cashBalance: 125, note: "opening correction" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.note).toBe("opening correction");
    }
  });

  it("rejects an oversized manual balance edit note", () => {
    expect(updateAccountSchema.safeParse({ note: "x".repeat(501) }).success).toBe(false);
  });

  it("accepts a YYYY-MM-DD occurrenceDate for backdated balance edits", () => {
    expect(
      updateAccountSchema.safeParse({ cashBalance: 125, occurrenceDate: "2026-06-01" }).success,
    ).toBe(true);
    expect(
      updateAccountSchema.safeParse({ cashBalance: 125, occurrenceDate: "June 1st" }).success,
    ).toBe(false);
  });

  it("rejects currency changes", () => {
    expect(updateAccountSchema.safeParse({ currency: "JPY" }).success).toBe(false);
  });

  it("accepts a corrected account type, which the route checks against the category", () => {
    expect(updateAccountSchema.safeParse({ type: "LIABILITY" }).success).toBe(true);
  });

  it("accepts category, name, and cashBalance edits", () => {
    const result = updateAccountSchema.safeParse({
      category: "BROKERAGE",
      name: "Renamed account",
      cashBalance: 250,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.category).toBe("BROKERAGE");
      expect(result.data.name).toBe("Renamed account");
      expect(result.data.cashBalance).toBe(250);
    }
  });
});

describe("Decimal-backed CRUD number schemas", () => {
  // The money columns hold Decimal(28, 8); the ceiling that binds is the JSON
  // wire format, where an IEEE double keeps ~15.95 significant digits.
  const MAX = 1e15;
  const UNDER_MAX = 999_999_999_999_999;

  const cases: [string, (value: number) => { success: boolean }][] = [
    [
      "account cashBalance",
      (value) =>
        createAccountSchema.safeParse({
          name: "Cash",
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: value,
        }),
    ],
    [
      "account cashBalance (update)",
      (value) => updateAccountSchema.safeParse({ cashBalance: value }),
    ],
    [
      "holding quantity",
      (value) =>
        createHoldingSchema.safeParse({
          symbol: "AAPL",
          name: "Apple",
          assetType: "STOCK",
          quantity: value,
        }),
    ],
    [
      "holding unitPrice",
      (value) =>
        createHoldingSchema.safeParse({
          symbol: "AAPL",
          name: "Apple",
          assetType: "STOCK",
          quantity: 1,
          unitPrice: value,
        }),
    ],
    [
      "holding transaction quantity",
      (value) => updateTransactionSchema.safeParse({ id: "t1", type: "BUY", quantity: value }),
    ],
    [
      "cash transaction amount",
      (value) => createCashTransactionSchema.safeParse({ type: "DEPOSIT", amount: value }),
    ],
    [
      "recurring cash amount",
      (value) =>
        createRecurringCashTransactionSchema.safeParse({
          type: "DEPOSIT",
          amount: value,
          frequency: "MONTHLY",
          startDate: "2026-01-01",
        }),
    ],
    [
      "recurring investment amount",
      (value) =>
        createRecurringInvestmentSchema.safeParse({
          symbol: "VT",
          name: "Vanguard Total World",
          assetType: "ETF",
          amount: value,
          frequency: "MONTHLY",
          startDate: "2026-01-01",
        }),
    ],
    [
      "goal targetAmount",
      (value) =>
        createGoalSchema.safeParse({ name: "House", targetAmount: value, scope: "NET_WORTH" }),
    ],
    [
      "stock watch recordPrice",
      (value) =>
        createStockWatchItemSchema.safeParse({
          symbol: "TSLA",
          name: "Tesla",
          recordPrice: value,
          recordDate: "2026-06-14",
        }),
    ],
  ];

  it.each(cases)("rejects 1e15 for %s", (_label, parse) => {
    expect(parse(MAX).success).toBe(false);
  });

  it.each(cases)("accepts just under 1e15 for %s", (_label, parse) => {
    expect(parse(UNDER_MAX).success).toBe(true);
  });

  // Holding.strike stays Decimal(18, 4), so it keeps a tighter ceiling than
  // the widened money columns.
  const parseStrike = (strike: number) =>
    createHoldingSchema.safeParse({
      symbol: "AAPL240119C00150000",
      name: "AAPL Call",
      assetType: "OPTION",
      quantity: 1,
      strike,
    });

  it("rejects 1e14 for option strike", () => {
    expect(parseStrike(1e14).success).toBe(false);
  });

  it("accepts just under 1e14 for option strike", () => {
    expect(parseStrike(99_999_999_999_999).success).toBe(true);
  });
});

describe("createHoldingSchema", () => {
  const base = { symbol: "aapl", name: "Apple", quantity: 10, assetType: "STOCK" as const };

  it("uppercases the symbol and defaults currency to USD", () => {
    const result = createHoldingSchema.safeParse(base);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.symbol).toBe("AAPL");
      expect(result.data.currency).toBe("USD");
    }
  });

  it("rejects a zero quantity", () => {
    expect(createHoldingSchema.safeParse({ ...base, quantity: 0 }).success).toBe(false);
  });

  it("rejects a negative quantity", () => {
    expect(createHoldingSchema.safeParse({ ...base, quantity: -1 }).success).toBe(false);
  });

  it("accepts an optional positive buy unit price", () => {
    expect(createHoldingSchema.safeParse(base).success).toBe(true);

    const result = createHoldingSchema.safeParse({ ...base, unitPrice: 180.25 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.unitPrice).toBe(180.25);
    }
  });

  it("rejects a non-positive buy unit price", () => {
    expect(createHoldingSchema.safeParse({ ...base, unitPrice: 0 }).success).toBe(false);
    expect(createHoldingSchema.safeParse({ ...base, unitPrice: -1 }).success).toBe(false);
  });

  it("accepts an OPTION holding with a valid OCC symbol", () => {
    const result = createHoldingSchema.safeParse({
      symbol: "AAPL240119C00150000",
      name: "AAPL Call",
      quantity: 1,
      assetType: "OPTION",
    });
    expect(result.success).toBe(true);
    // contractMultiplier defaults to the OCC-standard 100.
    if (result.success && result.data.assetType === "OPTION") {
      expect(result.data.contractMultiplier).toBe(100);
    }
  });

  it("rejects an OPTION holding whose symbol is not a valid OCC contract", () => {
    const result = createHoldingSchema.safeParse({
      symbol: "AAPL",
      name: "AAPL Call",
      quantity: 1,
      assetType: "OPTION",
    });
    expect(result.success).toBe(false);
  });
});

describe("updateHoldingSchema", () => {
  it("allows a zero quantity (closing an option position)", () => {
    expect(updateHoldingSchema.safeParse({ id: "h1", quantity: 0 }).success).toBe(true);
  });

  it("rejects a negative quantity", () => {
    expect(updateHoldingSchema.safeParse({ id: "h1", quantity: -5 }).success).toBe(false);
  });

  it("refuses to convert a holding to OPTION via PATCH", () => {
    expect(updateHoldingSchema.safeParse({ id: "h1", assetType: "OPTION" }).success).toBe(false);
  });

  it("permits switching between non-option asset types", () => {
    expect(updateHoldingSchema.safeParse({ id: "h1", assetType: "ETF" }).success).toBe(true);
  });
});

describe("updateTransactionSchema", () => {
  it("rejects a non-positive quantity for BUY/SELL", () => {
    expect(updateTransactionSchema.safeParse({ id: "t1", type: "BUY", quantity: 0 }).success).toBe(
      false,
    );
    expect(
      updateTransactionSchema.safeParse({ id: "t1", type: "SELL", quantity: -2 }).success,
    ).toBe(false);
  });

  it("rejects a zero adjustment for EDIT but allows non-zero", () => {
    expect(updateTransactionSchema.safeParse({ id: "t1", type: "EDIT", quantity: 0 }).success).toBe(
      false,
    );
    expect(
      updateTransactionSchema.safeParse({ id: "t1", type: "EDIT", quantity: -3 }).success,
    ).toBe(true);
  });

  it("rejects a non-ISO createdAt", () => {
    expect(updateTransactionSchema.safeParse({ id: "t1", createdAt: "2026-06-14" }).success).toBe(
      false,
    );
    expect(
      updateTransactionSchema.safeParse({ id: "t1", createdAt: "2026-06-14T00:00:00.000Z" })
        .success,
    ).toBe(true);
  });
});

describe("cash transaction schemas", () => {
  it("requires a positive amount for DEPOSIT/WITHDRAWAL", () => {
    expect(createCashTransactionSchema.safeParse({ type: "DEPOSIT", amount: 0 }).success).toBe(
      false,
    );
    expect(createCashTransactionSchema.safeParse({ type: "WITHDRAWAL", amount: 100 }).success).toBe(
      true,
    );
  });

  it("rejects a zero EDIT adjustment but allows a negative one", () => {
    expect(createCashTransactionSchema.safeParse({ type: "EDIT", amount: 0 }).success).toBe(false);
    expect(createCashTransactionSchema.safeParse({ type: "EDIT", amount: -50 }).success).toBe(true);
  });

  it("enforces per-type amount rules on update", () => {
    expect(
      updateCashTransactionSchema.safeParse({ id: "c1", type: "DEPOSIT", amount: -1 }).success,
    ).toBe(false);
    expect(
      updateCashTransactionSchema.safeParse({ id: "c1", type: "EDIT", amount: 0 }).success,
    ).toBe(false);
  });

  it("accepts an optional YYYY-MM-DD occurrenceDate on create", () => {
    expect(
      createCashTransactionSchema.safeParse({
        type: "DEPOSIT",
        amount: 100,
        occurrenceDate: "2026-01-15",
      }).success,
    ).toBe(true);
    // Omitted is fine — analysis/display fall back to createdAt.
    expect(createCashTransactionSchema.safeParse({ type: "DEPOSIT", amount: 100 }).success).toBe(
      true,
    );
  });

  it("rejects a malformed occurrenceDate on create", () => {
    expect(
      createCashTransactionSchema.safeParse({
        type: "WITHDRAWAL",
        amount: 50,
        occurrenceDate: "not-a-date",
      }).success,
    ).toBe(false);
    // Datetime strings are not calendar days.
    expect(
      createCashTransactionSchema.safeParse({
        type: "WITHDRAWAL",
        amount: 50,
        occurrenceDate: "2026-01-15T00:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      createCashTransactionSchema.safeParse({
        type: "EDIT",
        amount: -5,
        occurrenceDate: "2026-13-40",
      }).success,
    ).toBe(false);
  });

  it("accepts occurrenceDate (or null to clear it) on update", () => {
    expect(
      updateCashTransactionSchema.safeParse({ id: "c1", occurrenceDate: "2025-12-31" }).success,
    ).toBe(true);
    expect(updateCashTransactionSchema.safeParse({ id: "c1", occurrenceDate: null }).success).toBe(
      true,
    );
    expect(
      updateCashTransactionSchema.safeParse({ id: "c1", occurrenceDate: "31/12/2025" }).success,
    ).toBe(false);
  });

  it("rejects an oversized note (#517)", () => {
    expect(
      createCashTransactionSchema.safeParse({
        type: "DEPOSIT",
        amount: 100,
        note: "x".repeat(501),
      }).success,
    ).toBe(false);
  });
});

describe("createGoalSchema", () => {
  it("requires a positive target amount", () => {
    expect(
      createGoalSchema.safeParse({ name: "House", targetAmount: 0, scope: "NET_WORTH" }).success,
    ).toBe(false);
  });

  it("rejects a malformed target date", () => {
    expect(
      createGoalSchema.safeParse({
        name: "House",
        targetAmount: 100,
        scope: "NET_WORTH",
        targetDate: "06/14/2026",
      }).success,
    ).toBe(false);
  });
});

describe("createStockWatchItemSchema", () => {
  const base = {
    symbol: "tsla",
    name: "Tesla",
    recordPrice: 250,
    recordDate: "2026-06-14",
  };

  it("uppercases the symbol and accepts a valid record date", () => {
    const result = createStockWatchItemSchema.safeParse(base);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.symbol).toBe("TSLA");
  });

  it("rejects a non-positive record price", () => {
    expect(createStockWatchItemSchema.safeParse({ ...base, recordPrice: 0 }).success).toBe(false);
  });

  it("rejects a malformed record date", () => {
    expect(
      createStockWatchItemSchema.safeParse({ ...base, recordDate: "2026/06/14" }).success,
    ).toBe(false);
  });
});

describe("updateSnapshotAnnotationSchema", () => {
  it("accepts nullable label and note fields", () => {
    expect(updateSnapshotAnnotationSchema.safeParse({ label: null, note: null }).success).toBe(
      true,
    );
    expect(
      updateSnapshotAnnotationSchema.safeParse({ label: "Bonus paid", note: "Annual event" })
        .success,
    ).toBe(true);
  });

  it("enforces label and note length limits", () => {
    expect(updateSnapshotAnnotationSchema.safeParse({ label: "x".repeat(81) }).success).toBe(false);
    expect(updateSnapshotAnnotationSchema.safeParse({ note: "x".repeat(501) }).success).toBe(false);
  });
});

describe("deleteAccountsSchema", () => {
  it("accepts a non-empty array of string ids", () => {
    expect(deleteAccountsSchema.safeParse({ ids: ["a1", "a2"] }).success).toBe(true);
  });

  it("rejects non-string elements, empty arrays, and non-array ids", () => {
    expect(deleteAccountsSchema.safeParse({ ids: [123] }).success).toBe(false);
    expect(deleteAccountsSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(deleteAccountsSchema.safeParse({ ids: { a: 1 } }).success).toBe(false);
    expect(deleteAccountsSchema.safeParse({}).success).toBe(false);
  });

  it("caps the array length at 200", () => {
    expect(deleteAccountsSchema.safeParse({ ids: Array(201).fill("x") }).success).toBe(false);
  });
});

describe("snapshotsQuerySchema", () => {
  it("coerces valid date strings and defaults currency to USD", () => {
    const result = snapshotsQuerySchema.safeParse({ from: "2026-01-01", to: "2026-06-30" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.from).toBeInstanceOf(Date);
      expect(result.data.currency).toBe("USD");
    }
  });

  it("rejects garbage dates and malformed currency", () => {
    expect(snapshotsQuerySchema.safeParse({ from: "garbage" }).success).toBe(false);
    expect(snapshotsQuerySchema.safeParse({ currency: "USDX" }).success).toBe(false);
  });

  it("accepts an empty query", () => {
    const result = snapshotsQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.from).toBeUndefined();
      expect(result.data.currency).toBe("USD");
    }
  });
});

describe("dataImportSchema", () => {
  const importWithCashBalance = (cashBalance: number | string) =>
    dataImportSchema.safeParse({
      version: "1.2",
      accounts: [
        {
          name: "Checking",
          type: "ASSET",
          category: "BANK",
          currency: "IDR",
          cashBalance,
        },
      ],
    });

  it.each([
    ["a numeric cashBalance", 999_999_999_999_999],
    ["a decimal-string cashBalance", "999999999999999.12345678"],
  ])("accepts %s just under the supported maximum", (_label, cashBalance) => {
    expect(importWithCashBalance(cashBalance).success).toBe(true);
  });

  it.each([
    ["a numeric cashBalance", 1e15],
    ["a decimal-string cashBalance", "1000000000000000"],
  ])("rejects %s at or above the supported maximum", (_label, cashBalance) => {
    const result = importWithCashBalance(cashBalance);

    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues[0];
    expect(issue.message).toBe("Value exceeds supported precision");
    expect(issue.path).toEqual(["accounts", 0, "cashBalance"]);
  });

  it("accepts Prisma Decimal JSON values, including scientific notation, in a 1.5 backup", () => {
    // Prisma's Decimal.toJSON uses the runtime's default toExpNeg (-7), so any
    // stored amount below 1e-7 exports as "1e-8" / "1.23e-7" rather than fixed
    // decimal notation. An app export must always import back unchanged.
    const exported = (value: string) => JSON.parse(JSON.stringify(new Decimal(value))) as string;
    for (const value of ["0.0000001", "0.00000001", "0.000000123"]) {
      const encoded = exported(value);
      expect(encoded).toMatch(/e/i);
      const result = dataImportSchema.safeParse({
        version: "1.5",
        accounts: [
          {
            name: "Crypto",
            type: "ASSET",
            category: "CRYPTO_WALLET",
            currency: "USD",
            cashBalance: "0",
            holdings: [
              {
                symbol: "BTC",
                name: "Bitcoin",
                quantity: encoded,
                currency: "USD",
                assetType: "CRYPTO",
                transactions: [
                  {
                    type: "BUY",
                    quantity: encoded,
                    unitPrice: exported(value),
                    cashDebit: exported(value),
                  },
                ],
              },
            ],
            cashTransactions: [{ type: "DEPOSIT", amount: encoded }],
          },
        ],
      });
      expect(result.success, `exported Decimal ${value} was ${encoded}`).toBe(true);
    }
  });

  it("preserves scientific strings and exact eight-place precision across migration fields", () => {
    const result = dataImportSchema.safeParse({
      version: "1.6",
      accounts: [
        {
          name: "Legacy brokerage",
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: "-123456789012345.12345678",
          holdings: [
            {
              symbol: "BTC",
              name: "Bitcoin",
              quantity: "1e-8",
              currency: "USD",
              assetType: "CRYPTO",
              transactions: [
                {
                  type: "BUY",
                  quantity: "1.25E-7",
                  unitPrice: "2.5e-7",
                  cashDebit: "-0.00000001",
                },
              ],
            },
          ],
          cashTransactions: [{ type: "EDIT", amount: "-987654321098765.87654321" }],
          recurringCashTransactions: [
            {
              type: "DEPOSIT",
              amount: "5e-7",
              frequency: "MONTHLY",
              startDate: "2026-01-01T00:00:00.000Z",
              nextRunDate: "2026-02-01T00:00:00.000Z",
            },
          ],
          recurringInvestments: [
            {
              symbol: "BTC",
              name: "Bitcoin",
              assetType: "CRYPTO",
              holdingCurrency: "USD",
              amount: "1E+2",
              frequency: "MONTHLY",
              startDate: "2026-01-01T00:00:00.000Z",
              nextRunDate: "2026-02-01T00:00:00.000Z",
            },
          ],
        },
      ],
      snapshots: [
        {
          date: "2026-01-01T00:00:00.000Z",
          totalAssets: "1.2e-1",
          totalLiabilities: "0",
          netWorth: "1.2e-1",
          baseCurrency: "USD",
        },
      ],
      goals: [{ name: "Tiny", targetAmount: "1e-7", targetCurrency: "USD", scope: "NET_WORTH" }],
      stockWatchItems: [
        {
          symbol: "BTC",
          name: "Bitcoin",
          currency: "USD",
          recordPrice: "1.5e-7",
          recordDate: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    const account = result.data.accounts[0];
    expect(account.cashBalance).toBe("-123456789012345.12345678");
    expect(account.holdings?.[0].quantity).toBe("1e-8");
    expect(account.holdings?.[0].transactions?.[0]).toEqual(
      expect.objectContaining({
        quantity: "1.25E-7",
        unitPrice: "2.5e-7",
        cashDebit: "-0.00000001",
      }),
    );
    expect(account.cashTransactions?.[0].amount).toBe("-987654321098765.87654321");
    expect(account.recurringCashTransactions?.[0].amount).toBe("5e-7");
    expect(account.recurringInvestments?.[0].amount).toBe("1E+2");
    expect(result.data.goals?.[0].targetAmount).toBe("1e-7");
    expect(result.data.stockWatchItems?.[0].recordPrice).toBe("1.5e-7");
    expect(result.data.snapshots?.[0].totalAssets).toBe("1.2e-1");
  });

  it.each([
    "999999999999999.99999999",
    "-999999999999999.99999999",
    "999999999999999.999999994",
    "-999999999999999.999999994",
    "9.999999999999999999999999e13",
    "-9.999999999999999999999999e13",
    "1e-7",
    "1.23E-8",
  ])("accepts exact in-range decimal %s without Number rounding", (cashBalance) => {
    expect(importWithCashBalance(cashBalance).success).toBe(true);
  });

  it.each([
    "1e15",
    "1E15",
    "1e+15",
    "1.0e15",
    "1.0000000000000001e15",
    "-1e15",
    "9.999999999999999999999999e14",
    "-9.999999999999999999999999e14",
    "9.999999999999999999999999e15",
  ])("rejects out-of-range scientific value %s", (cashBalance) => {
    const result = importWithCashBalance(cashBalance);

    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues[0];
    expect(issue.message).toBe("Value exceeds supported precision");
    expect(issue.path).toEqual(["accounts", 0, "cashBalance"]);
  });

  it.each([
    "1e" + "9".repeat(100_000),
    "1e-" + "9".repeat(100_000),
    "1e400",
    "1e-1001",
    "0e999999",
  ])("rejects enormous exponents without expansion (%#)", (cashBalance) => {
    expect(importWithCashBalance(cashBalance).success).toBe(false);
  });

  it.each([
    "1e",
    "1e+",
    "1e-",
    "e-7",
    ".5e-7",
    "1.e-7",
    "+1e-7",
    "1e--7",
    "1e7.5",
    "1e7e8",
    " 1e-7",
    "1e-7 ",
    "NaN",
    "Infinity",
    "0x10",
    "1,000e-7",
    "-",
  ])("rejects malformed decimal %s", (cashBalance) => {
    expect(importWithCashBalance(cashBalance).success).toBe(false);
  });

  it("keeps ordinary decimal strings and numbers backward compatible", () => {
    const fixed = importWithCashBalance("000123.4500");
    expect(fixed.success).toBe(true);
    if (fixed.success) expect(fixed.data.accounts[0].cashBalance).toBe("000123.4500");
    expect(importWithCashBalance(-123.45).success).toBe(true);
    expect(importWithCashBalance("0").success).toBe(true);
    expect(importWithCashBalance("-0").success).toBe(true);
  });

  it("checks scientific unit price sign exactly without Number underflow", () => {
    const backup = (unitPrice: string) => ({
      version: "1.5",
      accounts: [
        {
          name: "Brokerage",
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: "0",
          holdings: [
            {
              symbol: "BTC",
              name: "Bitcoin",
              quantity: "1",
              currency: "USD",
              assetType: "CRYPTO",
              transactions: [{ type: "BUY", quantity: "1", unitPrice }],
            },
          ],
        },
      ],
    });
    expect(dataImportSchema.safeParse(backup("1e-7")).success).toBe(true);
    expect(dataImportSchema.safeParse(backup("-1e-7")).success).toBe(false);
    expect(dataImportSchema.safeParse(backup("0e0")).success).toBe(false);
    expect(dataImportSchema.safeParse(backup("-0.0")).success).toBe(false);
  });

  it("applies the tighter scientific strike ceiling", () => {
    const backup = (strike: string) => ({
      version: "1.5",
      accounts: [
        {
          name: "Options",
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: "0",
          holdings: [
            {
              symbol: "AAPL240119C00150000",
              name: "AAPL Call",
              quantity: "1",
              currency: "USD",
              assetType: "OPTION",
              strike,
            },
          ],
        },
      ],
    });
    expect(dataImportSchema.safeParse(backup("9.9999e13")).success).toBe(true);
    expect(dataImportSchema.safeParse(backup("1e14")).success).toBe(false);
  });

  const importWithStrike = (strike: string | number) =>
    dataImportSchema.safeParse({
      version: "1.6",
      accounts: [
        {
          name: "Options",
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: "0",
          holdings: [
            {
              symbol: "AAPL240119C00150000",
              name: "AAPL Call",
              quantity: "1",
              currency: "USD",
              assetType: "OPTION",
              strike,
            },
          ],
        },
      ],
    });

  const importWithUnitPrice = (unitPrice?: string | number | null) => {
    const transaction: Record<string, unknown> = { type: "BUY", quantity: "1" };
    if (unitPrice !== undefined) transaction.unitPrice = unitPrice;
    return dataImportSchema.safeParse({
      version: "1.6",
      accounts: [
        {
          name: "Brokerage",
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: "0",
          holdings: [
            {
              symbol: "BTC",
              name: "Bitcoin",
              quantity: "1",
              currency: "USD",
              assetType: "CRYPTO",
              transactions: [transaction],
            },
          ],
        },
      ],
    });
  };

  const STRIKE_MAX = "99999999999999.9999";
  const STRIKE_THRESHOLD = "99999999999999.99995";
  const STRIKE_THRESHOLD_SCIENTIFIC = "9.999999999999999995e13";
  const STRIKE_BELOW_SCIENTIFIC = "9.999999999999999994e13";
  const STRIKE_OVERFLOW_SCIENTIFIC = "9.999999999999999999e13";

  it.each([
    STRIKE_MAX,
    "99999999999999.99994",
    "99999999999999.999949999999999999999999",
    STRIKE_BELOW_SCIENTIFIC,
    "9.999999999999999994E+13",
    `0000${STRIKE_MAX}`,
    `0000${STRIKE_BELOW_SCIENTIFIC}`,
    `-${STRIKE_MAX}`,
    "-99999999999999.99994",
    `-${STRIKE_BELOW_SCIENTIFIC}`,
  ])("accepts strike %s below the Decimal(18,4) half-unit rounding threshold", (strike) => {
    const result = importWithStrike(strike);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.accounts[0].holdings?.[0].strike).toBe(strike);
  });

  it.each([
    STRIKE_THRESHOLD,
    `${STRIKE_THRESHOLD}000`,
    STRIKE_THRESHOLD_SCIENTIFIC,
    "9.999999999999999995E+13",
    STRIKE_OVERFLOW_SCIENTIFIC,
    `0000${STRIKE_THRESHOLD}`,
    `-${STRIKE_THRESHOLD}`,
    `-${STRIKE_THRESHOLD_SCIENTIFIC}`,
    `-${STRIKE_OVERFLOW_SCIENTIFIC}`,
  ])("rejects strike %s at or above the Decimal(18,4) rounding threshold", (strike) => {
    const result = importWithStrike(strike);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0]).toEqual(
      expect.objectContaining({
        message: "Value exceeds supported precision",
        path: ["accounts", 0, "holdings", 0, "strike"],
      }),
    );
  });

  it("keeps representable cashBalance values and rejects those that round to the upper bound", () => {
    expect(importWithCashBalance("999999999999999.99999999").success).toBe(true);
    expect(importWithCashBalance("999999999999999.999999994").success).toBe(true);
    expect(importWithCashBalance("999999999999999.999999995").success).toBe(false);
    expect(importWithCashBalance("999999999999999.999999999").success).toBe(false);
    expect(importWithCashBalance("-999999999999999.999999994").success).toBe(true);
    expect(importWithCashBalance("-999999999999999.999999995").success).toBe(false);
  });

  it.each([
    "5e-9",
    "5E-9",
    "5.00000000000000000000e-9",
    "5000000000e-18",
    "0.000000005",
    "0.000000005000000",
    "000000005e-9",
    "5.000000001e-9",
    "1e-7",
    "1.2e-7",
  ])("accepts positive unitPrice %s at or above half the stored decimal unit", (unitPrice) => {
    const result = importWithUnitPrice(unitPrice);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.accounts[0].holdings?.[0].transactions?.[0].unitPrice).toBe(unitPrice);
  });

  it.each([5e-9, 1e-8, 1.5e-7])("accepts numeric unitPrice %s at or above 5e-9", (unitPrice) => {
    const result = importWithUnitPrice(unitPrice);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.accounts[0].holdings?.[0].transactions?.[0].unitPrice).toBe(unitPrice);
  });

  it.each([
    "1e-324",
    "4.99999999999999999999e-9",
    "4.999999999999999999999999999999e-9",
    "4.999999999E-9",
    "0.000000004999999999999999999999",
    "0.000000004",
    "4e-9",
    "0.0000000005",
    "0",
    "-0",
    "0.000000000",
    "-5e-9",
    "-0.000000005",
  ])("rejects unitPrice %s that is non-positive or rounds to zero", (unitPrice) => {
    const result = importWithUnitPrice(unitPrice);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0]).toEqual(
      expect.objectContaining({
        message: "Buy unit price must be positive",
        path: ["accounts", 0, "holdings", 0, "transactions", 0, "unitPrice"],
      }),
    );
  });

  it.each([4e-9, 4.999999999999999e-9, Number.MIN_VALUE, 0, -5e-9])(
    "rejects numeric unitPrice %s that is non-positive or rounds to zero",
    (unitPrice) => {
      const result = importWithUnitPrice(unitPrice);

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.issues[0]).toEqual(
        expect.objectContaining({
          message: "Buy unit price must be positive",
          path: ["accounts", 0, "holdings", 0, "transactions", 0, "unitPrice"],
        }),
      );
    },
  );

  it("keeps null and omitted unitPrice accepted", () => {
    const cleared = importWithUnitPrice(null);
    expect(cleared.success).toBe(true);
    if (cleared.success) {
      expect(cleared.data.accounts[0].holdings?.[0].transactions?.[0].unitPrice).toBeNull();
    }

    const omitted = importWithUnitPrice();
    expect(omitted.success).toBe(true);
    if (omitted.success) {
      expect(omitted.data.accounts[0].holdings?.[0].transactions?.[0].unitPrice).toBeUndefined();
    }
  });

  it.each(["1e-324", "4.99999999999999999999e-9", "0.000000004", "0", "-0"])(
    "keeps rounding-to-zero decimal %s accepted and unchanged outside unitPrice",
    (value) => {
      const result = dataImportSchema.safeParse({
        version: "1.6",
        accounts: [
          {
            name: "Brokerage",
            type: "ASSET",
            category: "BROKERAGE",
            currency: "USD",
            cashBalance: value,
            holdings: [
              {
                symbol: "BTC",
                name: "Bitcoin",
                quantity: value,
                currency: "USD",
                assetType: "CRYPTO",
                transactions: [{ type: "BUY", quantity: value, cashDebit: value }],
              },
            ],
            cashTransactions: [{ type: "EDIT", amount: value }],
          },
        ],
        snapshots: [
          {
            date: "2026-01-01T00:00:00.000Z",
            totalAssets: value,
            totalLiabilities: value,
            netWorth: value,
            baseCurrency: "USD",
          },
        ],
        goals: [{ name: "Tiny", targetAmount: value, targetCurrency: "USD", scope: "NET_WORTH" }],
        stockWatchItems: [
          {
            symbol: "BTC",
            name: "Bitcoin",
            currency: "USD",
            recordPrice: value,
            recordDate: "2026-01-01T00:00:00.000Z",
          },
        ],
      });

      expect(result.success).toBe(true);
      if (!result.success) return;
      const account = result.data.accounts[0];
      expect(account.cashBalance).toBe(value);
      expect(account.holdings?.[0].quantity).toBe(value);
      expect(account.holdings?.[0].transactions?.[0].cashDebit).toBe(value);
      expect(account.cashTransactions?.[0].amount).toBe(value);
      expect(result.data.snapshots?.[0]).toEqual(
        expect.objectContaining({ totalAssets: value, totalLiabilities: value, netWorth: value }),
      );
      expect(result.data.goals?.[0].targetAmount).toBe(value);
      expect(result.data.stockWatchItems?.[0].recordPrice).toBe(value);
    },
  );

  it.each(["1.5", "1.6"])("leaves a valid %s backup's decimal strings unchanged", (version) => {
    const values = {
      cashBalance: "999999999999999.99999999",
      quantity: "0.00000001",
      unitPrice: "5e-9",
      cashDebit: "-123456789012345.12345678",
      amount: "-123.4500",
      strike: STRIKE_MAX,
    };
    const backup = {
      version,
      accounts: [
        {
          name: "Brokerage",
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: values.cashBalance,
          holdings: [
            {
              symbol: "BTC",
              name: "Bitcoin",
              quantity: values.quantity,
              currency: "USD",
              assetType: "CRYPTO",
              transactions: [
                {
                  type: "BUY",
                  quantity: values.quantity,
                  unitPrice: values.unitPrice,
                  cashDebit: values.cashDebit,
                },
              ],
            },
            {
              symbol: "AAPL240119C00150000",
              name: "AAPL Call",
              quantity: "1",
              currency: "USD",
              assetType: "OPTION",
              strike: values.strike,
            },
          ],
          cashTransactions: [{ type: "EDIT", amount: values.amount }],
        },
      ],
    };
    const result = dataImportSchema.safeParse(backup);

    expect(result.success).toBe(true);
    if (!result.success) return;
    const account = result.data.accounts[0];
    expect(account.cashBalance).toBe(values.cashBalance);
    expect(account.holdings?.[0].quantity).toBe(values.quantity);
    expect(account.holdings?.[0].transactions?.[0]).toEqual(
      expect.objectContaining({
        unitPrice: values.unitPrice,
        cashDebit: values.cashDebit,
      }),
    );
    expect(account.holdings?.[1].strike).toBe(values.strike);
    expect(account.cashTransactions?.[0].amount).toBe(values.amount);
  });

  it.each(["totalAssets", "totalLiabilities", "netWorth"] as const)(
    "validates snapshot %s with the actual two-place storage scale",
    (field) => {
      const backup = (value: string | number) => ({
        version: "1.6",
        accounts: [],
        snapshots: [
          {
            date: "2026-01-01T00:00:00.000Z",
            totalAssets: "0",
            totalLiabilities: "0",
            netWorth: "0",
            baseCurrency: "USD",
            [field]: value,
          },
        ],
      });
      for (const value of [
        "999999999999999.99",
        "999999999999999.994",
        "-999999999999999.994",
        "9.99999999999999994E+14",
        999999999999999.9,
      ]) {
        expect(dataImportSchema.safeParse(backup(value)).success, String(value)).toBe(true);
      }
      for (const value of [
        "999999999999999.995",
        "-999999999999999.995",
        "9.99999999999999995e14",
        1e15,
      ]) {
        const result = dataImportSchema.safeParse(backup(value));
        expect(result.success, String(value)).toBe(false);
        if (!result.success)
          expect(result.error.issues[0]).toEqual(
            expect.objectContaining({
              message: "Value exceeds supported precision",
              path: ["snapshots", 0, field],
            }),
          );
      }
    },
  );

  it("rejects an excessive PostgreSQL input scale before reaching a write", () => {
    const boundary = "1." + "0".repeat(16_383);
    expect(importWithCashBalance(boundary).success).toBe(true);
    expect(importWithCashBalance(boundary + "0e1").success).toBe(true);
    for (const value of [boundary + "0e0", boundary + "e-1", "0." + "0".repeat(16_384)]) {
      const result = importWithCashBalance(value);
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues[0]).toEqual(
          expect.objectContaining({
            message: "Value exceeds supported precision",
            path: ["accounts", 0, "cashBalance"],
          }),
        );
    }
  });

  it("rejects an imported settings locale outside supported locales", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      settings: { baseCurrency: "USD", locale: "fr-FR" },
      accounts: [],
    });

    expect(result.success).toBe(false);
  });

  it("preserves transaction occurrenceDate and recurring materialization provenance", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      accounts: [
        {
          name: "Checking",
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: "100",
          holdings: [
            {
              symbol: "VT",
              name: "Vanguard Total World",
              quantity: "1",
              currency: "USD",
              assetType: "ETF",
              transactions: [
                { type: "BUY", quantity: "1", occurrenceDate: "2026-06-01T00:00:00.000Z" },
                { type: "SELL", quantity: "1", occurrenceDate: null },
              ],
            },
          ],
          cashTransactions: [
            {
              type: "DEPOSIT",
              amount: "50",
              occurrenceDate: "2026-06-15T00:00:00.000Z",
              materializedAt: "2026-06-15T21:30:00.000Z",
              materializedAtEstimated: false,
            },
            { type: "WITHDRAWAL", amount: "10", occurrenceDate: null },
            { type: "DEPOSIT", amount: "5" },
          ],
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;

    const account = result.data.accounts[0];
    expect(account.holdings?.[0].transactions?.map((t) => t.occurrenceDate)).toEqual([
      "2026-06-01T00:00:00.000Z",
      null,
    ]);
    expect(account.cashTransactions?.map((t) => t.occurrenceDate)).toEqual([
      "2026-06-15T00:00:00.000Z",
      null,
      undefined,
    ]);
    expect(account.cashTransactions?.map((t) => t.materializedAt)).toEqual([
      "2026-06-15T21:30:00.000Z",
      undefined,
      undefined,
    ]);
    expect(account.cashTransactions?.map((t) => t.materializedAtEstimated)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("restores a sold-out holding, its cash proceeds and an account saved with a mismatch", () => {
    const result = dataImportSchema.safeParse({
      version: "1.5",
      accounts: [
        {
          name: "Old",
          type: "ASSET",
          category: "CREDIT_CARD",
          currency: "USD",
          cashBalance: "1500",
          holdings: [
            {
              symbol: "NVDA",
              name: "NVIDIA",
              quantity: "0",
              currency: "USD",
              assetType: "STOCK",
              transactions: [
                { type: "SELL", quantity: "5", unitPrice: "300", cashDebit: "-1500.00000000" },
              ],
            },
          ],
        },
      ],
    });
    expect(result.success).toBe(true);
    const holding = result.data?.accounts[0].holdings?.[0];
    expect(holding?.quantity).toBe("0");
    expect(holding?.transactions?.[0].cashDebit).toBe("-1500.00000000");
  });

  it("preserves holding transaction DCA provenance and bounds its cash debit", () => {
    const backup = (cashDebit: unknown) => ({
      version: "1.5",
      accounts: [
        {
          name: "Brokerage",
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: "100",
          holdings: [
            {
              symbol: "NVDA",
              name: "NVIDIA",
              quantity: "5",
              currency: "USD",
              assetType: "STOCK",
              transactions: [
                {
                  type: "BUY",
                  quantity: "5",
                  materializedAt: "2026-01-01T21:30:00.000Z",
                  cashDebit,
                },
                // A pre-1.5 row omits both fields entirely.
                { type: "BUY", quantity: "3" },
              ],
            },
          ],
        },
      ],
    });

    const result = dataImportSchema.safeParse(backup("1000.00000000"));
    expect(result.success).toBe(true);
    if (result.success) {
      const transactions = result.data.accounts[0].holdings?.[0].transactions;
      expect(transactions?.map((t) => t.materializedAt)).toEqual([
        "2026-01-01T21:30:00.000Z",
        undefined,
      ]);
      expect(transactions?.map((t) => t.cashDebit)).toEqual(["1000.00000000", undefined]);
    }

    // Same magnitude ceiling as every other imported amount: an oversized value
    // must fail with a field path, not as a Prisma overflow at write time.
    expect(dataImportSchema.safeParse(backup(1e15)).success).toBe(false);
    expect(dataImportSchema.safeParse(backup(null)).success).toBe(true);
  });

  it("preserves imported holding transaction unitPrice through parsing", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      accounts: [
        {
          name: "Checking",
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: "100",
          holdings: [
            {
              symbol: "VT",
              name: "Vanguard Total World",
              quantity: "1",
              currency: "USD",
              assetType: "ETF",
              transactions: [
                { type: "BUY", quantity: "1", unitPrice: "180.25" },
                { type: "SELL", quantity: "1", unitPrice: null },
                { type: "EDIT", quantity: "-0.5" },
              ],
            },
          ],
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.data.accounts[0].holdings?.[0].transactions?.map((t) => t.unitPrice)).toEqual([
      "180.25",
      null,
      undefined,
    ]);
  });

  it("rejects a non-datetime occurrenceDate", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      accounts: [
        {
          name: "Checking",
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: "0",
          cashTransactions: [{ type: "DEPOSIT", amount: "1", occurrenceDate: "not-a-date" }],
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects non-numeric imported decimals", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      accounts: [
        {
          name: "Checking",
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: "not-a-number",
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects malformed imported snapshot and goal dates", () => {
    expect(
      dataImportSchema.safeParse({
        version: "1.2",
        accounts: [],
        snapshots: [
          {
            date: "not-a-date",
            totalAssets: "1",
            totalLiabilities: "0",
            netWorth: "1",
            baseCurrency: "USD",
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      dataImportSchema.safeParse({
        version: "1.2",
        accounts: [],
        goals: [
          {
            name: "House",
            targetAmount: "100",
            targetCurrency: "USD",
            targetDate: "not-a-date",
            scope: "NET_WORTH",
          },
        ],
      }).success,
    ).toBe(false);
  });

  // #517 — bounded string lengths on imported rows (prevents multi-MB padding
  // across up to 200 accounts x 2000 holdings x 10,000 transactions).
  it("rejects oversized imported account name", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      accounts: [
        {
          name: "x".repeat(101),
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: "0",
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects oversized imported holding symbol and name", () => {
    const baseAccount = {
      name: "Checking",
      type: "ASSET" as const,
      category: "BANK" as const,
      currency: "USD",
      cashBalance: "0",
    };

    expect(
      dataImportSchema.safeParse({
        version: "1.2",
        accounts: [
          {
            ...baseAccount,
            holdings: [
              {
                symbol: "x".repeat(33),
                name: "Vanguard Total World",
                quantity: "1",
                currency: "USD",
                assetType: "ETF",
              },
            ],
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      dataImportSchema.safeParse({
        version: "1.2",
        accounts: [
          {
            ...baseAccount,
            holdings: [
              {
                symbol: "VT",
                name: "x".repeat(101),
                quantity: "1",
                currency: "USD",
                assetType: "ETF",
              },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects oversized imported holding-transaction and cash-transaction notes", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      accounts: [
        {
          name: "Checking",
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: "0",
          holdings: [
            {
              symbol: "VT",
              name: "Vanguard Total World",
              quantity: "1",
              currency: "USD",
              assetType: "ETF",
              transactions: [{ type: "BUY", quantity: "1", note: "x".repeat(501) }],
            },
          ],
          cashTransactions: [{ type: "DEPOSIT", amount: "1", note: "x".repeat(501) }],
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects oversized imported goal name", () => {
    const result = dataImportSchema.safeParse({
      version: "1.2",
      accounts: [],
      goals: [
        {
          name: "x".repeat(101),
          targetAmount: "100",
          targetCurrency: "USD",
          scope: "NET_WORTH",
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("round-trips an account's recurring cash transaction and recurring investment", () => {
    const result = dataImportSchema.safeParse({
      version: "1.3",
      accounts: [
        {
          name: "Checking",
          type: "ASSET",
          category: "BANK",
          currency: "USD",
          cashBalance: "100",
          recurringCashTransactions: [
            {
              id: "rct_1",
              type: "DEPOSIT",
              amount: "500",
              frequency: "MONTHLY",
              startDate: "2026-01-01T00:00:00.000Z",
              nextRunDate: "2026-08-01T00:00:00.000Z",
              isActive: true,
            },
          ],
          recurringInvestments: [
            {
              id: "ri_1",
              symbol: "VT",
              name: "Vanguard Total World",
              assetType: "ETF",
              holdingCurrency: "USD",
              amount: "200",
              frequency: "MONTHLY",
              startDate: "2026-01-01T00:00:00.000Z",
              nextRunDate: "2026-08-01T00:00:00.000Z",
              isActive: true,
            },
          ],
          cashTransactions: [{ type: "DEPOSIT", amount: "500", recurringId: "rct_1" }],
          holdings: [
            {
              symbol: "VT",
              name: "Vanguard Total World",
              quantity: "1",
              currency: "USD",
              assetType: "ETF",
              transactions: [{ type: "BUY", quantity: "1", recurringId: "ri_1" }],
            },
          ],
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;

    const account = result.data.accounts[0];
    expect(account.recurringCashTransactions?.[0].id).toBe("rct_1");
    expect(account.recurringInvestments?.[0].id).toBe("ri_1");
    expect(account.cashTransactions?.[0].recurringId).toBe("rct_1");
    expect(account.holdings?.[0].transactions?.[0].recurringId).toBe("ri_1");
  });

  it("rejects an over-limit stockWatchItems array", () => {
    const result = dataImportSchema.safeParse({
      version: "1.3",
      accounts: [],
      stockWatchItems: Array.from({ length: 501 }, (_, i) => ({
        symbol: `SYM${i}`,
        name: "Example Corp",
        currency: "USD",
        recordPrice: "100",
        recordDate: "2026-06-01T00:00:00.000Z",
      })),
    });

    expect(result.success).toBe(false);
  });

  it("accepts a stockWatchItems array within the limit", () => {
    const result = dataImportSchema.safeParse({
      version: "1.3",
      accounts: [],
      stockWatchItems: [
        {
          symbol: "AAPL",
          name: "Apple Inc",
          currency: "USD",
          recordPrice: "195.5",
          recordDate: "2026-06-01T00:00:00.000Z",
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("accepts a v1.3 backup without calendarEntries", () => {
    const result = dataImportSchema.safeParse({ version: "1.3", accounts: [] });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.calendarEntries).toBeUndefined();
  });

  it("round-trips valid v1.4 calendar entries", () => {
    const result = dataImportSchema.safeParse({
      version: "1.4",
      accounts: [],
      calendarEntries: [
        {
          title: "US CPI",
          eventDate: "2026-08-12",
          startTimeMinutes: 510,
          timeZone: "Asia/Taipei",
          category: "ECONOMIC_INDICATOR",
          description: "Consensus 2.8%",
          sourceUrl: "https://example.gov/cpi",
          createdAt: "2026-07-24T01:00:00.000Z",
          updatedAt: "2026-07-24T02:00:00.000Z",
        },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.calendarEntries).toEqual([
        {
          title: "US CPI",
          eventDate: "2026-08-12",
          startTimeMinutes: 510,
          timeZone: "Asia/Taipei",
          category: "ECONOMIC_INDICATOR",
          description: "Consensus 2.8%",
          sourceUrl: "https://example.gov/cpi",
          createdAt: "2026-07-24T01:00:00.000Z",
          updatedAt: "2026-07-24T02:00:00.000Z",
        },
      ]);
    }
  });

  it("rejects invalid calendar time pairs and non-http source URLs in backups", () => {
    const base = {
      version: "1.4",
      accounts: [],
      calendarEntries: [
        {
          title: "US CPI",
          eventDate: "2026-08-12",
          startTimeMinutes: 510,
          timeZone: null,
          category: "ECONOMIC_INDICATOR",
        },
      ],
    };
    expect(dataImportSchema.safeParse(base).success).toBe(false);
    expect(
      dataImportSchema.safeParse({
        ...base,
        calendarEntries: [
          {
            ...base.calendarEntries[0],
            startTimeMinutes: null,
            sourceUrl: "javascript:alert(1)",
          },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("calendar entry schemas", () => {
  const valid = {
    title: "US CPI",
    eventDate: "2026-08-12",
    startTimeMinutes: 510,
    timeZone: "Asia/Taipei",
    category: "ECONOMIC_INDICATOR",
    description: "Consensus 2.8%",
    sourceUrl: "https://example.gov/cpi",
  };

  it("accepts all-day and paired timed entries", () => {
    expect(calendarEntryInputSchema.safeParse(valid).success).toBe(true);
    expect(
      calendarEntryInputSchema.safeParse({
        ...valid,
        startTimeMinutes: null,
        timeZone: null,
      }).success,
    ).toBe(true);
  });

  it("rejects half-paired time fields, invalid minutes, and invalid IANA zones", () => {
    expect(calendarEntryInputSchema.safeParse({ ...valid, timeZone: null }).success).toBe(false);
    expect(calendarEntryInputSchema.safeParse({ ...valid, startTimeMinutes: 1440 }).success).toBe(
      false,
    );
    expect(calendarEntryInputSchema.safeParse({ ...valid, timeZone: "Mars/Olympus" }).success).toBe(
      false,
    );
  });

  it("trims text and accepts only http/https source URLs", () => {
    const parsed = calendarEntryInputSchema.safeParse({
      ...valid,
      title: "  CPI  ",
      description: "   ",
      sourceUrl: "ftp://example.gov/report",
    });
    expect(parsed.success).toBe(false);
    const good = calendarEntryInputSchema.parse({
      ...valid,
      title: "  CPI  ",
      description: "   ",
      sourceUrl: "  https://example.gov/report  ",
    });
    expect(good.title).toBe("CPI");
    expect(good.description).toBeNull();
    expect(good.sourceUrl).toBe("https://example.gov/report");
  });
});

describe("holding transaction note limits", () => {
  it("rejects new notes longer than 500 characters", async () => {
    const { updateTransactionSchema } = await import("@/lib/validators");
    expect(updateTransactionSchema.safeParse({ id: "tx1", note: "x".repeat(501) }).success).toBe(
      false,
    );
  });
});

describe("supported currency validation", () => {
  it("rejects an unsupported account currency before it can reach net worth", () => {
    const result = createAccountSchema.safeParse({
      name: "Typo",
      type: "ASSET",
      category: "BANK",
      currency: "XXX",
      cashBalance: 100,
    });
    expect(result.success).toBe(false);
  });

  it("accepts a supported account currency", () => {
    const result = createAccountSchema.safeParse({
      name: "Taipei",
      type: "ASSET",
      category: "BANK",
      currency: "TWD",
      cashBalance: 100,
    });
    expect(result.success).toBe(true);
  });

  it("rejects an unsupported base or goal currency", () => {
    expect(updateSettingsSchema.safeParse({ baseCurrency: "XXX" }).success).toBe(false);
    expect(
      createGoalSchema.safeParse({
        name: "House",
        targetAmount: 1_000_000,
        targetCurrency: "XXX",
        scope: "TOTAL",
      }).success,
    ).toBe(false);
  });

  it("rejects an unsupported currency in the history query", () => {
    expect(snapshotsQuerySchema.safeParse({ currency: "XXX" }).success).toBe(false);
    expect(snapshotsQuerySchema.safeParse({ currency: "TWD" }).success).toBe(true);
  });
});

describe("account name validation", () => {
  const base = { type: "ASSET", category: "BANK", currency: "USD" } as const;

  it("rejects a whitespace-only name", () => {
    expect(createAccountSchema.safeParse({ ...base, name: "   " }).success).toBe(false);
  });

  it("stores the trimmed name", () => {
    const result = createAccountSchema.safeParse({ ...base, name: "  Chase  " });
    expect(result.success && result.data.name).toBe("Chase");
  });
});

describe("cash occurrenceDate bounds", () => {
  const parse = (occurrenceDate: string) =>
    createCashTransactionSchema.safeParse({ type: "DEPOSIT", amount: 50, occurrenceDate }).success;
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  it("accepts today and the next UTC day, rejects later dates and pre-1970", () => {
    expect(parse(day(0))).toBe(true);
    expect(parse(day(1))).toBe(true);
    expect(parse(day(2))).toBe(false);
    expect(parse("2999-03-01")).toBe(false);
    expect(parse("1900-01-01")).toBe(false);
    expect(parse("1970-01-01")).toBe(true);
  });

  it("applies to edits and to inline balance changes", () => {
    const edit = (occurrenceDate: string) =>
      updateCashTransactionSchema.safeParse({ id: "c1", occurrenceDate }).success;
    expect(edit("1970-01-01")).toBe(true);
    expect(edit("2999-03-01")).toBe(false);
    const balance = (occurrenceDate: string) =>
      updateAccountSchema.safeParse({ cashBalance: 1, occurrenceDate }).success;
    expect(balance("1970-01-01")).toBe(true);
    expect(balance("2999-03-01")).toBe(false);
  });
});

describe("watchlist recordDate bounds", () => {
  const base = { symbol: "AAPL", name: "Apple", recordPrice: 100 };
  it("rejects a future record date on create and update", () => {
    expect(
      createStockWatchItemSchema.safeParse({ ...base, recordDate: "2999-01-01" }).success,
    ).toBe(false);
    expect(
      createStockWatchItemSchema.safeParse({ ...base, recordDate: "2026-01-02" }).success,
    ).toBe(true);
    expect(updateStockWatchItemSchema.safeParse({ recordDate: "2999-01-01" }).success).toBe(false);
  });
});
