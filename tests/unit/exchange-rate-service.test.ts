import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// exchange-rate-service imports `server-only` (aliased in vitest.config),
// `@/lib/prisma` (loads env + a real DB client) and `@/lib/logger`
// (loads Sentry). resolveRate is pure, so we stub those import-time
// dependencies and exercise the function against an in-memory rate map.
const db = vi.hoisted(() => ({
  currencies: [] as string[],
  exchangeRates: [] as { fromCurrency: string; toCurrency: string; rate: number }[],
  /** Persisted `updatedAt` stamps, the only column the freshness gate aggregates. */
  rateStamps: [] as { fromCurrency: string; updatedAt: Date }[],
  cacheTags: [] as string[],
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: vi.fn(async () => db.currencies.map((currency) => ({ currency }))),
    exchangeRate: {
      findMany: vi.fn(async () => db.exchangeRates),
      // Mirrors MAX("updatedAt") WHERE "fromCurrency" = base.
      aggregate: vi.fn(async (args?: { where?: { fromCurrency?: string } }) => {
        const base = args?.where?.fromCurrency;
        const updatedAt = db.rateStamps
          .filter((stamp) => stamp.fromCurrency === base)
          .reduce<Date | null>(
            (max, stamp) => (max === null || stamp.updatedAt > max ? stamp.updatedAt : max),
            null,
          );
        return { _max: { updatedAt } };
      }),
    },
    $executeRawUnsafe: vi.fn(async () => 1),
  },
}));
vi.mock("next/cache", () => ({
  cacheTag: (tag: string) => db.cacheTags.push(tag),
  cacheLife: () => {},
}));
const logSpies = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
vi.mock("@/lib/logger", () => ({
  log: logSpies,
  withTiming: async <T>(name: string, fn: () => Promise<T>, meta?: Record<string, unknown>) => {
    try {
      return await fn();
    } catch (error) {
      logSpies.error(name, { ...meta, error: String(error) });
      throw error;
    }
  },
}));

const { resolveRate, fetchExchangeRates, getUnresolvedRatePairs, refreshExchangeRates } =
  await import("@/lib/services/exchange-rate-service");
const { prisma } = await import("@/lib/prisma");
const writeSpy = vi.mocked(prisma.$executeRawUnsafe);

describe("resolveRate", () => {
  it("returns 1 for an identity conversion", () => {
    expect(resolveRate(new Map(), "USD", "USD")).toBe(1);
  });

  it("uses a direct rate when present", () => {
    const map = new Map([["USD_TWD", 30]]);
    expect(resolveRate(map, "USD", "TWD")).toBe(30);
  });

  it("inverts when only the reverse pair exists", () => {
    const map = new Map([["USD_TWD", 30]]);
    expect(resolveRate(map, "TWD", "USD")).toBeCloseTo(1 / 30);
  });

  it("derives a cross rate via USD", () => {
    // TWD→EUR = (USD→EUR) / (USD→TWD) = 0.9 / 30
    const map = new Map([
      ["USD_TWD", 30],
      ["USD_EUR", 0.9],
    ]);
    expect(resolveRate(map, "TWD", "EUR")).toBeCloseTo(0.9 / 30);
  });

  it("derives a cross rate using inverse USD legs", () => {
    // Only TWD_USD and EUR_USD known → both legs inverted internally.
    const map = new Map([
      ["TWD_USD", 1 / 30],
      ["EUR_USD", 1 / 0.9],
    ]);
    expect(resolveRate(map, "TWD", "EUR")).toBeCloseTo(0.9 / 30);
  });

  it("returns undefined when no path resolves the pair", () => {
    const map = new Map([["USD_TWD", 30]]);
    expect(resolveRate(map, "JPY", "GBP")).toBeUndefined();
  });

  it("falls through to the cross rate instead of Infinity when the inverse rate is 0", () => {
    // No direct EUR_TWD rate, and the reverse pair TWD_EUR is stored as 0 —
    // it must not be inverted (1/0 = Infinity); it should fall through to
    // the USD cross-rate path instead.
    const map = new Map([
      ["TWD_EUR", 0],
      ["USD_TWD", 30],
      ["USD_EUR", 0.9],
    ]);
    expect(resolveRate(map, "EUR", "TWD")).toBeCloseTo(30 / 0.9);
  });
});

describe("getUnresolvedRatePairs", () => {
  beforeEach(() => {
    vi.mocked(prisma.$queryRaw).mockClear();
    db.currencies = [];
    db.exchangeRates = [];
    db.cacheTags = [];
  });

  it("fetches the distinct currency set in one user-scoped query and tracks price currency updates", async () => {
    await getUnresolvedRatePairs("user-1", "USD");
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(vi.mocked(prisma.$queryRaw).mock.calls[0].slice(1)).toEqual([
      "user-1",
      "user-1",
      "user-1",
    ]);
    expect(db.cacheTags).toContain("prices");
  });

  it("reports currencies that cannot resolve to base", async () => {
    // TWD resolves via the inverse of USD_TWD; JPY (a price-cache
    // denomination) has no direct, inverse, or USD-cross path.
    db.currencies = ["TWD", "USD", "JPY"];
    db.exchangeRates = [{ fromCurrency: "USD", toCurrency: "TWD", rate: 30 }];

    await expect(getUnresolvedRatePairs("user-1", "USD")).resolves.toEqual(["JPY→USD"]);
  });

  it("returns empty when all currencies resolve (incl. inverse and USD cross)", async () => {
    db.currencies = ["TWD", "EUR"];
    db.exchangeRates = [
      { fromCurrency: "USD", toCurrency: "TWD", rate: 30 },
      { fromCurrency: "USD", toCurrency: "EUR", rate: 0.9 },
    ];

    await expect(getUnresolvedRatePairs("user-1", "TWD")).resolves.toEqual([]);
  });

  it("ignores the base currency itself", async () => {
    db.currencies = ["USD"];

    await expect(getUnresolvedRatePairs("user-1", "USD")).resolves.toEqual([]);
  });

  it("covers goal and snapshot currencies, sorted", async () => {
    db.currencies = ["GBP", "AUD"];

    await expect(getUnresolvedRatePairs("user-1", "USD")).resolves.toEqual(["AUD→USD", "GBP→USD"]);
    expect(db.cacheTags).toEqual(
      expect.arrayContaining(["goals", "goals:user-1", "snapshots", "history:user-1"]),
    );
  });
});

describe("fetchExchangeRates", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    logSpies.info.mockClear();
    logSpies.warn.mockClear();
    logSpies.error.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.useRealTimers();
  });

  it("caps active FX requests at the cron deadline and leaves no later currency queued", async () => {
    vi.useFakeTimers();
    const deadlineAt = Date.now() + 50;
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
    globalThis.fetch = fetchSpy;
    const pending = fetchExchangeRates("EUR", { deadlineAt });
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchSpy.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await expect(pending).resolves.toEqual({});
    await expect(fetchExchangeRates("USD", { deadlineAt })).resolves.toEqual({});
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("aborts a slow Frankfurter request and skips the fallback even if it rejects late", async () => {
    vi.useFakeTimers();
    const request = Promise.withResolvers<Response>();
    const fetchSpy = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => request.promise);
    globalThis.fetch = fetchSpy;

    const pending = fetchExchangeRates("EUR");
    await vi.advanceTimersByTimeAsync(1_200);
    await expect(pending).resolves.toEqual({});

    request.reject(new Error("late network failure"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the original deadline through a slow fallback response body", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("frankfurter")) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        return new Response(null, { status: 500 });
      }
      const signal = init?.signal;
      return {
        json: () =>
          new Promise((_, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
      } as Response;
    });
    globalThis.fetch = fetchSpy;

    const pending = fetchExchangeRates("EUR");
    await vi.advanceTimersByTimeAsync(1_199);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const signal = fetchSpy.mock.calls[1][1]?.signal;
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({});
    expect(signal?.aborted).toBe(true);
  });

  it("skips Frankfurter entirely for a non-ECB base and uses er-api", async () => {
    // ASTT-A: Frankfurter (ECB) can't serve TWD — it returns a guaranteed
    // 404 — so the gate must skip it outright (no wasted round-trip, no
    // frankfurter.fallback warning) and go straight to the er-api source.
    const fetchSpy = vi.fn(
      async (_input: string | URL | Request) =>
        new Response(JSON.stringify({ result: "success", rates: { TWD: 32, USD: 1 } }), {
          status: 200,
        }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const rates = await fetchExchangeRates("TWD");

    // Returns the fallback's rates, with the base currency stripped.
    expect(rates).toEqual({ USD: 1 });
    // Frankfurter was never contacted.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).not.toContain("frankfurter");
    expect(logSpies.warn).not.toHaveBeenCalled();
    expect(logSpies.error).not.toHaveBeenCalled();
  });

  it("uses Frankfurter directly for a supported ECB base", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn(
      async (_input: string | URL | Request) =>
        new Response(JSON.stringify({ rates: { EUR: 0.9, TWD: 32 } }), { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const rates = await fetchExchangeRates("USD");

    expect(rates).toEqual({ EUR: 0.9, TWD: 32 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain("frankfurter");
    expect(logSpies.error).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("falls back to er-api with a breadcrumb warning when Frankfurter fails for an ECB base", async () => {
    // A transient Frankfurter failure for a supported base must stay a
    // warn-level breadcrumb (never a captured log.error) since er-api covers it.
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("frankfurter")) return new Response(null, { status: 500 });
      return new Response(JSON.stringify({ result: "success", rates: { EUR: 0.9, USD: 1 } }), {
        status: 200,
      });
    }) as typeof fetch;

    const rates = await fetchExchangeRates("USD");

    expect(rates).toEqual({ EUR: 0.9 });
    expect(logSpies.warn).toHaveBeenCalledWith(
      "rates.frankfurter.fallback",
      expect.objectContaining({ base: "USD" }),
    );
    expect(logSpies.error).not.toHaveBeenCalled();
  });

  it("returns {} and logs an error only when both sources fail", async () => {
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 500 })) as typeof fetch;

    const rates = await fetchExchangeRates("USD");

    expect(rates).toEqual({});
    expect(logSpies.error).toHaveBeenCalledWith(
      "rates.fetch.failed",
      expect.objectContaining({ base: "USD" }),
    );
  });

  it("redacts the base and raw Frankfurter fallback error for Demo market work", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("frankfurter")) {
        throw new Error("private USD SENTINEL_FX");
      }
      return new Response(JSON.stringify({ result: "success", rates: { EUR: 0.9, USD: 1 } }), {
        status: 200,
      });
    }) as typeof fetch;

    await fetchExchangeRates("USD", { redactIdentifiers: true });

    const logged = JSON.stringify([
      ...logSpies.info.mock.calls,
      ...logSpies.warn.mock.calls,
      ...logSpies.error.mock.calls,
    ]);
    expect(logged).not.toContain("USD");
    expect(logged).not.toContain("SENTINEL_FX");
    expect(logged).not.toContain("private");
  });

  it("redacts raw total-provider failures including timing logs", async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error("private USD SENTINEL_FX_TOTAL")) as typeof fetch;

    await expect(fetchExchangeRates("USD", { redactIdentifiers: true })).resolves.toEqual({});

    const logged = JSON.stringify(logSpies.error.mock.calls);
    expect(logged).not.toContain("USD");
    expect(logged).not.toContain("SENTINEL_FX_TOTAL");
    expect(logged).not.toContain("private");
  });

  it("redacts the currency from successful provider and skipped-fresh logs", async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ rates: { EUR: 0.9 } }), { status: 200 }),
    ) as typeof fetch;

    await fetchExchangeRates("USD", { redactIdentifiers: true });
    await refreshExchangeRates("USD", { force: true });
    logSpies.info.mockClear();
    await refreshExchangeRates("USD", { redactIdentifiers: true });

    const logged = JSON.stringify(logSpies.info.mock.calls);
    expect(logged).not.toContain("USD");
    expect(logged).toContain("operation");
  });
});

/**
 * Reads back the rows the service just wrote, the way PostgreSQL would.
 * Pre-fix the statement stamped every row with a SQL-side NOW(); the fix
 * parameterises the stamp so derived inverse rows can carry the epoch.
 */
function replayLastRateWrite(): { fromCurrency: string; toCurrency: string; updatedAt: Date }[] {
  const call = writeSpy.mock.calls.at(-1);
  if (!call) return [];
  const sql = String(call[0]);
  const params = call.slice(1).map(String);
  const perRow = sql.includes("::timestamptz") ? 4 : 3;
  const rows: { fromCurrency: string; toCurrency: string; updatedAt: Date }[] = [];
  for (let i = 0; i + perRow <= params.length; i += perRow) {
    rows.push({
      fromCurrency: params[i],
      toCurrency: params[i + 1],
      updatedAt: perRow === 4 ? new Date(params[i + 3]) : new Date(),
    });
  }
  return rows;
}

function jsonRatesResponse(rates: Record<string, number>) {
  return vi.fn(
    async () => new Response(JSON.stringify({ rates }), { status: 200 }),
  ) as typeof fetch;
}

describe("refreshExchangeRates — persisted freshness stamps", () => {
  const realFetch = globalThis.fetch;
  const EPOCH_ISO = "1970-01-01T00:00:00.000Z";

  beforeEach(() => {
    db.exchangeRates = [];
    db.rateStamps = [];
    writeSpy.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("stamps fetched rows with the refresh instant and derived inverse rows with the epoch", async () => {
    globalThis.fetch = jsonRatesResponse({ TWD: 32 });

    await refreshExchangeRates("DKK", { force: true });

    const [sql, ...params] = writeSpy.mock.calls.at(-1)!.map(String);
    // A derived row must never bump a genuine row's stamp back down.
    expect(sql).toContain('GREATEST("ExchangeRate"."updatedAt", EXCLUDED."updatedAt")');
    expect(sql).toContain("::timestamptz");
    // Rows are sorted by pair: DKK_TWD (fetched) then TWD_DKK (derived).
    expect(params.slice(0, 2)).toEqual(["DKK", "TWD"]);
    expect(Date.now() - new Date(params[3]).getTime()).toBeLessThan(60_000);
    expect(params.slice(4, 6)).toEqual(["TWD", "DKK"]);
    expect(params[7]).toBe(EPOCH_ISO);
  });

  it("does not let a derived inverse row satisfy its own base's freshness gate", async () => {
    globalThis.fetch = jsonRatesResponse({ NOK: 1.05 });

    // A genuine SEK refresh also writes the derived NOK_SEK row.
    await refreshExchangeRates("SEK", { force: true });
    db.rateStamps.push(...replayLastRateWrite());
    expect(db.rateStamps.some((stamp) => stamp.fromCurrency === "NOK")).toBe(true);

    // NOK has never been fetched, so it must still do its own round-trip.
    const result = await refreshExchangeRates("NOK");

    expect(result.skippedFresh).toBe(false);
    expect(result.updated).toBeGreaterThan(0);
  });

  it("still skips a base whose own forward rows were fetched recently", async () => {
    globalThis.fetch = jsonRatesResponse({ USD: 0.0027 });
    db.rateStamps.push({ fromCurrency: "HUF", updatedAt: new Date() });

    const result = await refreshExchangeRates("HUF");

    expect(result.skippedFresh).toBe(true);
    expect(result.nextRefreshAt).not.toBeNull();
    expect(writeSpy).not.toHaveBeenCalled();
  });
});

describe("refreshExchangeRates — inverse-rate precision", () => {
  const realFetch = globalThis.fetch;
  // 1 USD ≈ 89,500 LBP: the inverse needs more than 8 decimals to survive.
  const LBP_PER_USD = 89_500;
  const TRUNCATED_INVERSE = 0.00001117;

  beforeEach(() => {
    db.exchangeRates = [];
    db.rateStamps = [];
    writeSpy.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("sends the derived inverse with more than 8 decimals", async () => {
    globalThis.fetch = jsonRatesResponse({ LBP: LBP_PER_USD });

    await refreshExchangeRates("USD", { force: true });

    // Rows are sorted by pair: LBP_USD (derived) precedes USD_LBP (fetched).
    const params = writeSpy.mock.calls.at(-1)!.slice(1).map(String);
    expect(params.slice(0, 2)).toEqual(["LBP", "USD"]);
    expect(params[2].split(".")[1].length).toBeGreaterThan(8);
    expect(Number(params[2])).toBeCloseTo(1 / LBP_PER_USD, 15);
  });

  it("counts a rate that only differs past the 8th decimal as changed", async () => {
    // The stored inverse is the old Decimal(18, 8) truncation; the widened
    // column can hold the real value, so the refresh must report it changed.
    db.exchangeRates = [
      { fromCurrency: "USD", toCurrency: "LBP", rate: LBP_PER_USD },
      { fromCurrency: "LBP", toCurrency: "USD", rate: TRUNCATED_INVERSE },
    ];
    globalThis.fetch = jsonRatesResponse({ LBP: LBP_PER_USD });

    const result = await refreshExchangeRates("USD", { force: true });

    expect(result.changed).toBe(1);
  });

  it("still reports an unchanged rate as unchanged", async () => {
    db.exchangeRates = [
      { fromCurrency: "USD", toCurrency: "LBP", rate: LBP_PER_USD },
      { fromCurrency: "LBP", toCurrency: "USD", rate: 1 / LBP_PER_USD },
    ];
    globalThis.fetch = jsonRatesResponse({ LBP: LBP_PER_USD });

    const result = await refreshExchangeRates("USD", { force: true });

    expect(result.changed).toBe(0);
  });
});
