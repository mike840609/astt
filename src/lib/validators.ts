import { z } from "zod";
import {
  ACCOUNT_TYPES,
  ACCOUNT_CATEGORIES,
  HOLDING_ASSET_TYPES,
  HOLDING_TRANSACTION_TYPES,
  CASH_TRANSACTION_TYPES,
  RECURRING_FREQUENCIES,
  OPTION_TYPES,
  GOAL_SCOPES,
  isCategoryOfType,
} from "./enums";
import { SUPPORTED_LOCALES } from "@/i18n/config";
import { parseDateOnly } from "@/lib/calendar-date";
import { EARLIEST_RECURRING_START } from "@/lib/recurring-schedule";
import { CALENDAR_ENTRY_CATEGORIES } from "@/lib/types";
import { CURRENCIES } from "@/lib/currencies";

const OCC_SHAPE = /^[A-Z][A-Z0-9.\-]{0,5}\d{6}[CP]\d{8}$/;
const supportedLocaleSchema = z.enum(SUPPORTED_LOCALES);
const supportedCurrencySchema = z.enum(
  CURRENCIES.map((currency) => currency.code) as [string, ...string[]],
);
// Money and quantity columns are Decimal(28, 8) — 20 integer digits — so the
// database is no longer what binds. Every amount crosses the wire as a JSON
// `number`, and an IEEE double keeps ~15.95 significant digits. 1e15 is a
// magnitude guard, not a precision guarantee: it keeps accepted values an
// order of magnitude clear of 2^53 (~9.0e15), where doubles stop representing
// even whole units exactly. The column's eight fractional decimals all survive
// the wire only below 2^26 (~6.7e7), where one ulp is 2^-27 ≈ 7.5e-9; above
// that the step passes 1e-8, and at 1e15 a double steps by 0.125.
const CRUD_DECIMAL_ABS_MAX = 1_000_000_000_000_000;
const crudDecimalNumber = z
  .number()
  .gt(-CRUD_DECIMAL_ABS_MAX, "Value exceeds supported precision")
  .lt(CRUD_DECIMAL_ABS_MAX, "Value exceeds supported precision");
// Holding.strike stays Decimal(18, 4) — 14 integer digits — so it keeps the
// tighter ceiling its column can actually store.
const STRIKE_DECIMAL_ABS_MAX = 100_000_000_000_000;
const strikeDecimalNumber = z
  .number()
  .gt(-STRIKE_DECIMAL_ABS_MAX, "Value exceeds supported precision")
  .lt(STRIKE_DECIMAL_ABS_MAX, "Value exceeds supported precision");

const accountFields = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  type: z.enum(ACCOUNT_TYPES),
  category: z.enum(ACCOUNT_CATEGORIES),
  currency: supportedCurrencySchema,
  cashBalance: crudDecimalNumber.default(0),
});

export const createAccountSchema = accountFields.refine(
  (d) => isCategoryOfType(d.category, d.type),
  {
    message: "Category does not match the account type",
    path: ["category"],
  },
);

// Bounded to 1970 .. tomorrow in UTC, the latest calendar day anywhere on Earth (UTC+14).
const pastCalendarDay = z.iso
  .date("Must be a valid YYYY-MM-DD date")
  .refine((d) => d >= "1970-01-01", "Date is too far in the past")
  .refine(
    (d) => d <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    "Date cannot be in the future",
  );

// A changed type or category is checked against the stored other half in the
// PATCH route, so an account saved with a mismatch can still be renamed.
export const updateAccountSchema = accountFields
  .extend({
    currency: z.never("Currency cannot be changed after account creation"),
    isActive: z.boolean(),
    isPinned: z.boolean(),
    // Without the create default: zod fills it in for a missing key even behind
    // .partial(), so renaming or archiving an account set its balance to 0.
    cashBalance: crudDecimalNumber,
    note: z.string().max(500).optional().nullable(),
    // Calendar day (YYYY-MM-DD) stamped onto the EDIT cash transaction a
    // manual balance change creates — lets the inline balance editor backdate
    // the cash flow (#500). Ignored when the balance is not changing.
    occurrenceDate: pastCalendarDay.optional(),
  })
  .partial();

export const reorderAccountsSchema = z.object({
  type: z.enum(ACCOUNT_TYPES),
  pinnedIds: z.array(z.string().min(1)),
  unpinnedIds: z.array(z.string().min(1)),
});

const NON_OPTION_ASSET_TYPES = HOLDING_ASSET_TYPES.filter((t) => t !== "OPTION") as Exclude<
  (typeof HOLDING_ASSET_TYPES)[number],
  "OPTION"
>[];

const baseHoldingFields = {
  symbol: z
    .string()
    .min(1, "Symbol is required")
    .max(32)
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1, "Name is required").max(100),
  quantity: crudDecimalNumber.positive("Quantity must be positive"),
  unitPrice: crudDecimalNumber.positive("Buy unit price must be positive").optional(),
  currency: z.string().length(3).default("USD"),
  // Take the cost out of the account's cash in the same step.
  payFromCash: z.boolean().optional(),
};

const createNonOptionHoldingSchema = z.object({
  ...baseHoldingFields,
  assetType: z.enum(NON_OPTION_ASSET_TYPES),
});

const createOptionHoldingSchema = z
  .object({
    ...baseHoldingFields,
    assetType: z.literal("OPTION"),
    underlyingSymbol: z.string().min(1).max(8).optional(),
    optionType: z.enum(OPTION_TYPES).optional(),
    strike: strikeDecimalNumber.positive().optional(),
    expiration: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}/)
      .optional(),
    contractMultiplier: z.literal(100).default(100),
  })
  .refine((d) => OCC_SHAPE.test(d.symbol), {
    message: "Invalid OCC option symbol",
    path: ["symbol"],
  });

export const createHoldingSchema = z
  .discriminatedUnion("assetType", [createNonOptionHoldingSchema, createOptionHoldingSchema])
  .refine((d) => !d.payFromCash || d.unitPrice !== undefined, {
    message: "A unit price is required to pay from cash",
    path: ["unitPrice"],
  });

export const updateHoldingSchema = z.object({
  id: z.string(),
  symbol: z
    .string()
    .min(1)
    .max(32)
    .transform((s) => s.toUpperCase())
    .optional(),
  name: z.string().trim().min(1).max(100).optional(),
  // 0 is allowed only to close an OPTION position (preserves the transaction
  // audit trail, which a DELETE would cascade away). The PATCH route rejects
  // quantity 0 for non-option holdings, where the asset type is known.
  quantity: crudDecimalNumber.nonnegative().optional(),
  // OPTION is deliberately excluded: converting a holding to OPTION via PATCH
  // would produce a row without the OCC fields (underlyingSymbol, optionType,
  // strike, expiration). Options can only be created via POST, which derives
  // those fields server-side from the OCC symbol. The PATCH route also rejects
  // assetType changes on existing OPTION holdings.
  assetType: z.enum(NON_OPTION_ASSET_TYPES).optional(),
  // The quantity change is a stock split or stock dividend, not a trade.
  isSplit: z.boolean().optional(),
});

export const sellHoldingSchema = z.object({
  id: z.string().min(1, "Holding ID required"),
  quantity: crudDecimalNumber.positive("Quantity must be positive"),
  unitPrice: crudDecimalNumber.positive("Sell unit price must be positive"),
  // False when the proceeds went somewhere this account does not track.
  toCash: z.boolean().default(true),
});

export const deleteHoldingSchema = z.object({
  id: z.string().min(1, "Holding ID required"),
});

export const deleteAccountsSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, "ids array required").max(200),
});

export const snapshotsQuerySchema = z.object({
  from: z.coerce.date("Must be a valid date").optional(),
  to: z.coerce.date("Must be a valid date").optional(),
  currency: supportedCurrencySchema.default("USD"),
});

export const updateSettingsSchema = z
  .object({
    baseCurrency: supportedCurrencySchema.optional(),
    secondaryCurrency: supportedCurrencySchema.nullable().optional(),
    locale: supportedLocaleSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.baseCurrency !== undefined &&
      data.secondaryCurrency !== undefined &&
      data.secondaryCurrency !== null &&
      data.baseCurrency === data.secondaryCurrency
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["secondaryCurrency"],
        message: "Secondary currency must differ from base currency",
      });
    }
  });

export const updateSnapshotAnnotationSchema = z.object({
  label: z.string().max(80).optional().nullable(),
  note: z.string().max(500).optional().nullable(),
});

// `type` is optional on update, so a discriminated union doesn't fit here —
// per-type quantity rules are enforced via superRefine (mirroring
// updateCashTransactionSchema below), and the PATCH route re-checks the
// merged (existing + patch) values via getHoldingTransactionQuantityError.
export const updateTransactionSchema = z
  .object({
    id: z.string(),
    quantity: crudDecimalNumber.optional(),
    // null clears it. The smallest price is the column's last decimal place.
    unitPrice: crudDecimalNumber
      .gte(0.00000001, "Unit price must be positive")
      .nullable()
      .optional(),
    type: z.enum(HOLDING_TRANSACTION_TYPES).optional(),
    note: z.string().max(500).optional().nullable(),
    createdAt: z.iso.datetime().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.quantity === undefined) return;
    if ((data.type === "BUY" || data.type === "SELL") && data.quantity <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: "Quantity must be positive",
      });
    }
    if (data.type === "EDIT" && data.quantity === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: "Adjustment quantity cannot be zero",
      });
    }
  });

const positiveCashAmount = crudDecimalNumber.positive("Amount must be positive");
const nonZeroCashAdjustment = crudDecimalNumber.refine((amount) => amount !== 0, {
  message: "Adjustment amount cannot be zero",
});
const cashNoteField = z.string().max(500).optional().nullable();
// When the cash flow actually happened, as a calendar day (YYYY-MM-DD) —
// matching the recurring-transaction date convention and the `@db.Date`
// column. Optional: when omitted the analysis pipeline falls back to
// `createdAt` (see #500). Nullable on update so an edit can clear a
// backdate and restore the createdAt fallback.

export const createCashTransactionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("DEPOSIT"),
    amount: positiveCashAmount,
    note: cashNoteField,
    occurrenceDate: pastCalendarDay.optional(),
  }),
  z.object({
    type: z.literal("WITHDRAWAL"),
    amount: positiveCashAmount,
    note: cashNoteField,
    occurrenceDate: pastCalendarDay.optional(),
  }),
  z.object({
    type: z.literal("EDIT"),
    amount: nonZeroCashAdjustment,
    note: cashNoteField,
    occurrenceDate: pastCalendarDay.optional(),
  }),
]);

export const updateCashTransactionSchema = z
  .object({
    id: z.string(),
    type: z.enum(CASH_TRANSACTION_TYPES).optional(),
    amount: crudDecimalNumber.optional(),
    note: cashNoteField,
    // No createdAt: it is when the balance moved, which the analysis relies on.
    occurrenceDate: pastCalendarDay.optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "DEPOSIT" || data.type === "WITHDRAWAL") {
      if (data.amount !== undefined && data.amount <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["amount"],
          message: "Amount must be positive",
        });
      }
    }
    if (data.type === "EDIT" && data.amount === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amount"],
        message: "Adjustment amount cannot be zero",
      });
    }
  });

// Recurring cash transactions (F6). Only DEPOSIT / WITHDRAWAL make sense for a
// recurring rule — EDIT is an explicit one-off balance adjustment, so it is
// excluded here. Dates are calendar days (YYYY-MM-DD); the cron materializes
// occurrences at its run time.
const RECURRING_CASH_TYPES = ["DEPOSIT", "WITHDRAWAL"] as const;

const recurringStart = z.iso
  .date("Must be a valid YYYY-MM-DD date")
  .refine((d) => d >= EARLIEST_RECURRING_START, "Date is too far in the past");

export const createRecurringCashTransactionSchema = z
  .object({
    type: z.enum(RECURRING_CASH_TYPES),
    amount: positiveCashAmount,
    frequency: z.enum(RECURRING_FREQUENCIES),
    note: cashNoteField,
    startDate: recurringStart,
    endDate: z.iso.date("Must be a valid YYYY-MM-DD date").optional().nullable(),
    // false: start with the next period instead of posting the past ones.
    backfill: z.boolean().optional(),
  })
  .refine((d) => !d.endDate || d.endDate >= d.startDate, {
    message: "End date must be on or after the start date",
    path: ["endDate"],
  });

export const updateRecurringCashTransactionSchema = z
  .object({
    type: z.enum(RECURRING_CASH_TYPES).optional(),
    amount: positiveCashAmount.optional(),
    frequency: z.enum(RECURRING_FREQUENCIES).optional(),
    note: cashNoteField,
    startDate: z.iso.date("Must be a valid YYYY-MM-DD date").optional(),
    endDate: z.iso.date("Must be a valid YYYY-MM-DD date").optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
    message: "End date must be on or after the start date",
    path: ["endDate"],
  });

// Recurring investments (F6 — dollar-cost averaging). `amount` is the cash
// invested per period (in the account's currency); shares are derived at
// materialization time. symbol/name/assetType/holdingCurrency are resolved
// client-side via the holding search before submit. OPTION is excluded
// (mirroring createHoldingSchema): an auto-created OPTION holding would lack
// the OCC fields and be mis-valued by net-worth — options can only be added
// via the dedicated OCC-deriving create path.
export const createRecurringInvestmentSchema = z
  .object({
    symbol: z
      .string()
      .min(1, "Symbol is required")
      .max(32)
      .transform((s) => s.toUpperCase()),
    name: z.string().trim().min(1, "Name is required").max(100),
    assetType: z.enum(NON_OPTION_ASSET_TYPES),
    holdingCurrency: z.string().length(3).default("USD"),
    amount: positiveCashAmount,
    frequency: z.enum(RECURRING_FREQUENCIES),
    note: cashNoteField,
    startDate: recurringStart,
    endDate: z.iso.date("Must be a valid YYYY-MM-DD date").optional().nullable(),
    // false: start with the next period instead of posting the past ones.
    backfill: z.boolean().optional(),
  })
  .refine((d) => !d.endDate || d.endDate >= d.startDate, {
    message: "End date must be on or after the start date",
    path: ["endDate"],
  });

export const updateRecurringInvestmentSchema = z
  .object({
    amount: positiveCashAmount.optional(),
    frequency: z.enum(RECURRING_FREQUENCIES).optional(),
    note: cashNoteField,
    startDate: z.iso.date("Must be a valid YYYY-MM-DD date").optional(),
    endDate: z.iso.date("Must be a valid YYYY-MM-DD date").optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
    message: "End date must be on or after the start date",
    path: ["endDate"],
  });

export const createGoalSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  targetAmount: crudDecimalNumber.positive("Target must be positive"),
  targetCurrency: supportedCurrencySchema.default("USD"),
  targetDate: z.iso.date("Must be a valid YYYY-MM-DD date").optional().nullable(),
  scope: z.enum(GOAL_SCOPES),
  scopeRefId: z.string().min(1).optional().nullable(),
});

// No default currency here either (see updateAccountSchema).
export const updateGoalSchema = createGoalSchema
  .extend({ targetCurrency: supportedCurrencySchema })
  .partial();

export const reorderGoalsSchema = z.object({
  orderedIds: z.array(z.string().min(1)),
});

const stockWatchItemFields = {
  symbol: z
    .string()
    .min(1, "Symbol is required")
    .max(32)
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1, "Name is required").max(120),
  exchange: z.string().max(80).default(""),
  currency: z.string().length(3).default("USD"),
  recordPrice: crudDecimalNumber.positive("Record price must be positive"),
  recordDate: pastCalendarDay,
  note: z.string().max(2000).optional().nullable(),
};

export const createStockWatchItemSchema = z.object(stockWatchItemFields);

export const updateStockWatchItemSchema = z.object({
  name: stockWatchItemFields.name.optional(),
  // unwrap() drops the create default (see updateAccountSchema).
  exchange: stockWatchItemFields.exchange.unwrap().optional(),
  currency: stockWatchItemFields.currency.unwrap().optional(),
  recordPrice: stockWatchItemFields.recordPrice.optional(),
  recordDate: stockWatchItemFields.recordDate.optional(),
  note: stockWatchItemFields.note,
});

export const reorderStocksSchema = z.object({
  orderedIds: z.array(z.string().min(1)),
});

const nullableTrimmedText = (max: number) =>
  z
    .string()
    .max(max)
    .trim()
    .transform((value) => value || null)
    .nullable()
    .optional();

const calendarTimeZone = z
  .string()
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
      return true;
    } catch {
      return false;
    }
  }, "Must be a valid IANA timezone")
  .nullable();

const calendarEntryFields = z.object({
  title: z.string().trim().min(1, "Title is required").max(120),
  eventDate: z.string().refine((value) => parseDateOnly(value) !== null, "Invalid date"),
  startTimeMinutes: z.number().int().min(0).max(1439).nullable(),
  timeZone: calendarTimeZone,
  category: z.enum(CALENDAR_ENTRY_CATEGORIES),
  description: nullableTrimmedText(4000),
  sourceUrl: z
    .string()
    .max(2048)
    .trim()
    .refine((value) => {
      if (!value) return true;
      try {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    }, "Source URL must use http or https")
    .transform((value) => value || null)
    .nullable()
    .optional(),
});

function enforceCalendarTimePair(
  value: { startTimeMinutes?: number | null; timeZone?: string | null },
  ctx: z.RefinementCtx,
) {
  if ((value.startTimeMinutes === null) !== (value.timeZone === null)) {
    ctx.addIssue({
      code: "custom",
      path: value.startTimeMinutes === null ? ["timeZone"] : ["startTimeMinutes"],
      message: "Time and timezone must both be set or both be empty",
    });
  }
}

export const calendarEntryInputSchema = calendarEntryFields.superRefine(enforceCalendarTimePair);

const createCalendarEarningsWatchSchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1).max(200),
  source: z.enum(["tracked", "manual"]).default("tracked"),
});

// Stored Decimal values can export in scientific notation ("1e-7", "1.23e-8").
// Parse the string structurally instead of through Number(): Number() rounds
// exact stored digits before validation and accepts some malformed forms. Huge
// exponents are capped while parsing so they cannot trigger expansion or
// overflow work; values that large are outside every supported column anyway.
const MAX_DECIMAL_EXPONENT = 1_000;
// PostgreSQL's unconstrained numeric input supports at most 16,383 digits
// after the decimal point, before rounding to a column's declared scale.
const MAX_DECIMAL_INPUT_SCALE = 16_383;
const DEFAULT_IMPORT_DECIMAL_SCALE = 8;
// The widest imported rounding threshold is 15 integral digits, 8 stored
// fractional digits and one tie-breaking digit. Never copy a huge mantissa.
const MAX_COMPARISON_DIGITS =
  Math.round(Math.log10(CRUD_DECIMAL_ABS_MAX)) + DEFAULT_IMPORT_DECIMAL_SCALE + 1;
type ParsedDecimalString = {
  negative: boolean;
  isZero: boolean;
  leadingDigits: string;
  // Floor(log10(|value|)), or null when exponent/scale exceeds support.
  highestExponent: number | null;
};
type DecimalMagnitude = {
  digits: string;
  exponent: number;
};

function parseDecimalString(value: string): ParsedDecimalString | null {
  if (value.length === 0) return null;
  let index = 0;
  let negative = false;
  if (value.charCodeAt(index) === 45 /* - */) {
    negative = true;
    index++;
  }
  if (index >= value.length) return null;

  let mantissaLength = 0;
  let firstNonZero = -1;
  let fractionalLength = 0;
  let leadingDigits = "";

  const integerStart = index;
  while (index < value.length) {
    const code = value.charCodeAt(index);
    if (code < 48 || code > 57) break;
    if (firstNonZero === -1 && code !== 48) firstNonZero = mantissaLength;
    if (firstNonZero !== -1 && leadingDigits.length < MAX_COMPARISON_DIGITS) {
      leadingDigits += value[index];
    }
    mantissaLength++;
    index++;
  }
  if (index === integerStart) return null;

  if (index < value.length && value.charCodeAt(index) === 46 /* . */) {
    index++;
    const fractionStart = index;
    while (index < value.length) {
      const code = value.charCodeAt(index);
      if (code < 48 || code > 57) break;
      if (firstNonZero === -1 && code !== 48) firstNonZero = mantissaLength;
      if (firstNonZero !== -1 && leadingDigits.length < MAX_COMPARISON_DIGITS) {
        leadingDigits += value[index];
      }
      mantissaLength++;
      fractionalLength++;
      index++;
    }
    if (index === fractionStart) return null;
  }

  let exponent = 0;
  let exponentOutOfSupport = false;
  if (index < value.length && (value.charCodeAt(index) === 101 || value.charCodeAt(index) === 69)) {
    index++;
    let exponentNegative = false;
    const signCode = value.charCodeAt(index);
    if (signCode === 43 || signCode === 45) {
      exponentNegative = signCode === 45;
      index++;
    }
    const exponentStart = index;
    let exponentValue = 0;
    let significantExponentDigits = 0;
    while (index < value.length) {
      const code = value.charCodeAt(index);
      if (code < 48 || code > 57) break;
      const digit = code - 48;
      if (significantExponentDigits > 0 || digit !== 0) {
        significantExponentDigits++;
        if (significantExponentDigits > 4) {
          exponentOutOfSupport = true;
        } else {
          exponentValue = exponentValue * 10 + digit;
          if (exponentValue > MAX_DECIMAL_EXPONENT) exponentOutOfSupport = true;
        }
      }
      index++;
    }
    if (index === exponentStart) return null;
    if (!exponentOutOfSupport) exponent = exponentNegative ? -exponentValue : exponentValue;
  }
  if (index !== value.length) return null;

  const isZero = firstNonZero === -1;
  const unsupported = exponentOutOfSupport || fractionalLength - exponent > MAX_DECIMAL_INPUT_SCALE;
  return {
    negative,
    isZero,
    leadingDigits,
    highestExponent: unsupported
      ? null
      : isZero
        ? 0
        : exponent + mantissaLength - firstNonZero - 1 - fractionalLength,
  };
}

// Threshold digits end in a nonzero digit, so a matching prefix means the
// magnitude is at least the threshold, regardless of any following digits.
function magnitudeAtLeast(parsed: ParsedDecimalString, threshold: DecimalMagnitude): boolean {
  if (parsed.highestExponent === null || parsed.isZero) return false;
  const thresholdHighestExponent = threshold.exponent + threshold.digits.length - 1;
  if (parsed.highestExponent !== thresholdHighestExponent) {
    return parsed.highestExponent > thresholdHighestExponent;
  }
  return parsed.leadingDigits.slice(0, threshold.digits.length) >= threshold.digits;
}

function decimalRoundingThreshold(absMax: number, scale: number): DecimalMagnitude {
  const integerDigits = Math.round(Math.log10(absMax));
  // Values at or above absMax - 0.5 * 10^-scale round to absMax (ties away
  // from zero), which is outside the supported bound or column precision.
  return {
    digits: "9".repeat(integerDigits + scale) + "5",
    exponent: -(scale + 1),
  };
}

const decimalStringSchema = z
  .string()
  .refine((value) => parseDecimalString(value) !== null, "Must be a decimal number");
// Imported amounts carry the same magnitude ceiling as the CRUD schemas, on
// both the string and the number branch, plus the persistence rounding guard.
// Without it an oversized backup value only fails at write time or produces
// data that cannot be re-imported.
const boundedDecimalSchema = (absMax: number, scale: number) => {
  const threshold = decimalRoundingThreshold(absMax, scale);
  return z.union([decimalStringSchema, z.number().finite()]).refine((value) => {
    const parsed = parseDecimalString(typeof value === "number" ? String(value) : value);
    return (
      parsed !== null && parsed.highestExponent !== null && !magnitudeAtLeast(parsed, threshold)
    );
  }, "Value exceeds supported precision");
};
const decimalSchema = boundedDecimalSchema(CRUD_DECIMAL_ABS_MAX, DEFAULT_IMPORT_DECIMAL_SCALE);
const strikeDecimalSchema = boundedDecimalSchema(STRIKE_DECIMAL_ABS_MAX, 4);
export const importSnapshotDecimalSchema = boundedDecimalSchema(CRUD_DECIMAL_ABS_MAX, 2);

const MAX_IMPORT_ACCOUNTS = 200;
const MAX_IMPORT_HOLDINGS_PER_ACCOUNT = 2_000;
const MAX_IMPORT_TRANSACTIONS_PER_HOLDING = 10_000;
const MAX_IMPORT_CASH_TRANSACTIONS_PER_ACCOUNT = 10_000;
const MAX_IMPORT_SNAPSHOTS = 10_000;
const MAX_IMPORT_GOALS = 500;
const MAX_IMPORT_RECURRING_RULES_PER_ACCOUNT = 100;
const MAX_IMPORT_STOCK_WATCH_ITEMS = 500;
const MAX_IMPORT_CALENDAR_ENTRIES = 10_000;

// Exports are produced by NextResponse.json (Dates → full ISO 8601 strings),
// so round-trip imports always carry valid ISO datetimes. Rejecting anything
// else turns a write-time Prisma 500 into a 400 with a field path.
const importTimestamp = z.iso.datetime().optional();
const importNullableTimestamp = z.iso.datetime().optional().nullable();

// Recurring-materialized transactions carry the UTC calendar day they belong
// to; manual rows export it as null. Preserve null as null — never default it,
// since analysis bucketing falls back to createdAt only when it is null.
const importOccurrenceDate = z.iso.datetime().optional().nullable();
const importMaterializedAt = z.iso.datetime().optional().nullable();
// The exact cash a holding transaction moved, in the account's currency:
// positive for a purchase, negative for a sale, 0 for a split. Absent in pre-1.5
// backups and null on rows that recorded none.
const importCashDebit = decimalSchema.optional().nullable();
// Decimal(28,8) rounds ties away from zero, so positive prices below half the
// last stored unit become 0 in the database and then cannot re-import as 0.
const MIN_POSITIVE_IMPORT_UNIT_PRICE: DecimalMagnitude = { digits: "5", exponent: -9 };

function isPositiveImportUnitPrice(value: string | number): boolean {
  const parsed = parseDecimalString(typeof value === "number" ? String(value) : value);
  return (
    parsed !== null && !parsed.negative && magnitudeAtLeast(parsed, MIN_POSITIVE_IMPORT_UNIT_PRICE)
  );
}

const importHoldingTransactionUnitPrice = decimalSchema
  .optional()
  .nullable()
  .refine((value) => value == null || isPositiveImportUnitPrice(value), {
    message: "Buy unit price must be positive",
  });

const importSettingsSchema = z
  .object({
    baseCurrency: z.string().length(3),
    secondaryCurrency: supportedCurrencySchema.nullable().optional(),
    locale: supportedLocaleSchema,
  })
  .superRefine((data, ctx) => {
    if (data.secondaryCurrency && data.secondaryCurrency === data.baseCurrency) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["secondaryCurrency"],
        message: "Secondary currency must differ from base currency",
      });
    }
  });

export const dataImportSchema = z.object({
  version: z.string(),
  settings: importSettingsSchema.optional().nullable(),
  accounts: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1).max(100),
        type: z.enum(ACCOUNT_TYPES),
        // Not checked against the type: older accounts may be saved with a
        // mismatch, and their backups must still import.
        category: z.enum(ACCOUNT_CATEGORIES),
        currency: z.string().length(3),
        cashBalance: decimalSchema,
        isActive: z.boolean().default(true),
        isPinned: z.boolean().default(false),
        sortOrder: z.number().int().default(0),
        createdAt: importTimestamp,
        updatedAt: importTimestamp,
        holdings: z
          .array(
            z.object({
              symbol: z.string().min(1).max(32),
              name: z.string().min(1).max(100),
              quantity: decimalSchema,
              currency: z.string().length(3),
              assetType: z.enum(HOLDING_ASSET_TYPES),
              createdAt: importTimestamp,
              updatedAt: importTimestamp,
              underlyingSymbol: z.string().optional().nullable(),
              optionType: z.enum(OPTION_TYPES).optional().nullable(),
              strike: strikeDecimalSchema.optional().nullable(),
              expiration: z.iso.datetime().optional().nullable(),
              contractMultiplier: z.number().int().optional().nullable(),
              transactions: z
                .array(
                  z.object({
                    type: z.enum(HOLDING_TRANSACTION_TYPES),
                    quantity: decimalSchema,
                    unitPrice: importHoldingTransactionUnitPrice,
                    // Older versions allowed longer holding notes. Preserve
                    // them on restore; the overall backup size is bounded.
                    note: z.string().optional().nullable(),
                    createdAt: importTimestamp,
                    occurrenceDate: importOccurrenceDate,
                    recurringId: z.string().optional().nullable(),
                    materializedAt: importMaterializedAt,
                    cashDebit: importCashDebit,
                  }),
                )
                .max(MAX_IMPORT_TRANSACTIONS_PER_HOLDING)
                .optional(),
            }),
          )
          .max(MAX_IMPORT_HOLDINGS_PER_ACCOUNT)
          .optional(),
        cashTransactions: z
          .array(
            z.object({
              type: z.enum(CASH_TRANSACTION_TYPES),
              amount: decimalSchema,
              note: z.string().max(500).optional().nullable(),
              createdAt: importTimestamp,
              occurrenceDate: importOccurrenceDate,
              recurringId: z.string().optional().nullable(),
              materializedAt: importMaterializedAt,
              materializedAtEstimated: z.boolean().default(false),
            }),
          )
          .max(MAX_IMPORT_CASH_TRANSACTIONS_PER_ACCOUNT)
          .optional(),
        // Bounded by the size of the backup only: accounts gain one for every
        // change, and a backup this app wrote must always import.
        unpaidHoldingChanges: z.array(z.object({ createdAt: z.iso.datetime() })).optional(),
        recurringCashTransactions: z
          .array(
            z.object({
              id: z.string().optional(),
              type: z.enum(RECURRING_CASH_TYPES),
              amount: decimalSchema,
              frequency: z.enum(RECURRING_FREQUENCIES),
              note: z.string().max(500).optional().nullable(),
              startDate: importTimestamp,
              endDate: importNullableTimestamp,
              nextRunDate: importTimestamp,
              isActive: z.boolean().default(true),
              createdAt: importTimestamp,
              updatedAt: importTimestamp,
            }),
          )
          .max(MAX_IMPORT_RECURRING_RULES_PER_ACCOUNT)
          .optional(),
        recurringInvestments: z
          .array(
            z.object({
              id: z.string().optional(),
              symbol: z.string().min(1),
              name: z.string().min(1),
              assetType: z.enum(NON_OPTION_ASSET_TYPES),
              holdingCurrency: z.string().length(3),
              amount: decimalSchema,
              frequency: z.enum(RECURRING_FREQUENCIES),
              note: z.string().max(500).optional().nullable(),
              startDate: importTimestamp,
              endDate: importNullableTimestamp,
              nextRunDate: importTimestamp,
              isActive: z.boolean().default(true),
              createdAt: importTimestamp,
              updatedAt: importTimestamp,
            }),
          )
          .max(MAX_IMPORT_RECURRING_RULES_PER_ACCOUNT)
          .optional(),
      }),
    )
    .max(MAX_IMPORT_ACCOUNTS),
  snapshots: z
    .array(
      z.object({
        date: z.iso.datetime(),
        totalAssets: importSnapshotDecimalSchema,
        totalLiabilities: importSnapshotDecimalSchema,
        netWorth: importSnapshotDecimalSchema,
        baseCurrency: z.string().length(3),
        breakdown: z.record(z.string(), z.unknown()).optional().nullable(),
        label: z.string().max(80).optional().nullable(),
        note: z.string().max(500).optional().nullable(),
        createdAt: importTimestamp,
      }),
    )
    .max(MAX_IMPORT_SNAPSHOTS)
    .optional(),
  goals: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        targetAmount: decimalSchema,
        targetCurrency: z.string().length(3),
        targetDate: z.iso.datetime().optional().nullable(),
        scope: z.enum(GOAL_SCOPES),
        scopeRefId: z.string().optional().nullable(),
        sortOrder: z.number().int().default(0),
        createdAt: importTimestamp,
        updatedAt: importTimestamp,
      }),
    )
    .max(MAX_IMPORT_GOALS)
    .optional(),
  stockWatchItems: z
    .array(
      z.object({
        id: z.string().optional(),
        symbol: stockWatchItemFields.symbol,
        name: stockWatchItemFields.name,
        exchange: stockWatchItemFields.exchange.optional(),
        currency: stockWatchItemFields.currency,
        recordPrice: decimalSchema,
        recordDate: importTimestamp,
        note: stockWatchItemFields.note,
        sortOrder: z.number().int().default(0),
        createdAt: importTimestamp,
        updatedAt: importTimestamp,
      }),
    )
    .max(MAX_IMPORT_STOCK_WATCH_ITEMS)
    .optional(),
  calendarEarningsWatch: z
    .array(
      createCalendarEarningsWatchSchema.extend({
        createdAt: importTimestamp,
      }),
    )
    .max(MAX_IMPORT_STOCK_WATCH_ITEMS)
    .refine(
      (items) => new Set(items.map((item) => item.symbol)).size === items.length,
      "Duplicate earnings watch symbol",
    )
    .optional(),
  calendarEntries: z
    .array(
      calendarEntryInputSchema.safeExtend({
        createdAt: importTimestamp,
        updatedAt: importTimestamp,
      }),
    )
    .max(MAX_IMPORT_CALENDAR_ENTRIES)
    .optional(),
});
