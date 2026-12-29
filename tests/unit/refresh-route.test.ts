import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  currencies: vi.fn(async (): Promise<{ currency: string }[]> => []),
  rateStarted: vi.fn(async (_currency: string) => {}),
  priceResult: {
    outcome: "total_failure",
    updated: 0,
    changed: 0,
    skippedFresh: 0,
    errors: ["Yahoo Finance batch failed"],
    nextRefreshAt: null,
    retryAfterSeconds: null,
  },
  principal: { kind: "formal" as const, userId: "user-1" } as
    | { kind: "formal"; userId: string }
    | { kind: "demo"; userId: string; expiresAt: Date },
}));

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/api-handler", () => ({
  withAuth:
    (
      handler: (
        request: Request,
        context: unknown,
        userId: string,
        principal: typeof h.principal,
      ) => Promise<Response>,
    ) =>
    (request: Request, context: unknown) =>
      handler(request, context, "user-1", h.principal),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimitCheckWithPrune: vi.fn(() => null),
  rateLimitKeyForSubject: vi.fn(() => "hmac:market-refresh"),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    setting: { findUnique: vi.fn(async () => ({ baseCurrency: "USD" })) },
    account: { groupBy: h.currencies },
  },
}));
vi.mock("@/lib/services/price-service", () => ({
  refreshPricesForUser: vi.fn(async () => h.priceResult),
}));
vi.mock("@/lib/services/exchange-rate-service", () => ({
  refreshExchangeRates: vi.fn(async (currency: string) => {
    await h.rateStarted(currency);
    return {
      updated: 0,
      changed: 0,
      skippedFresh: false,
      fetchFailed: false,
      nextRefreshAt: null,
    };
  }),
}));

describe("unified market refresh route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.priceResult = {
      outcome: "total_failure",
      updated: 0,
      changed: 0,
      skippedFresh: 0,
      errors: ["Yahoo Finance batch failed"],
      nextRefreshAt: null,
      retryAfterSeconds: null,
    };
    h.principal = { kind: "formal", userId: "user-1" };
  });

  it("starts quotes while the currencies are loading and caps simultaneous FX requests", async () => {
    const { POST } = await import("@/app/api/refresh/route");
    const { refreshPricesForUser } = await import("@/lib/services/price-service");
    const accounts = Promise.withResolvers<{ currency: string }[]>();
    h.currencies.mockReturnValueOnce(accounts.promise);
    let inFlight = 0;
    let peak = 0;
    const currencies = [
      "USD",
      "EUR",
      "GBP",
      "JPY",
      "CAD",
      "TWD",
      "AUD",
      "CNY",
      "CHF",
      "NZD",
      "THB",
    ];
    for (let i = 0; i < currencies.length; i++)
      h.rateStarted.mockImplementationOnce(async () => {
        peak = Math.max(peak, ++inFlight);
        await Promise.resolve();
        inFlight--;
      });
    const work = POST(new Request("http://unit.test/api/refresh", { method: "POST" }), undefined);
    await Promise.resolve();
    const started = vi.mocked(refreshPricesForUser).mock.calls.length;
    accounts.resolve(currencies.map((currency) => ({ currency })));
    expect((await work).status).toBe(200);
    expect(h.rateStarted.mock.calls.map(([currency]) => currency)).toEqual(currencies);
    expect(peak).toBe(5);
    expect(started).toBe(1);
  });

  it("returns the total price-refresh failure outcome to clients", async () => {
    const { POST } = await import("@/app/api/refresh/route");
    const response = await POST(
      new Request("http://unit.test/api/refresh", { method: "POST" }),
      undefined,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { prices: { outcome: "total_failure", fetchFailed: true } },
    });
  });

  it("refreshes market values without expiring holding costs", async () => {
    Object.assign(h.priceResult, { outcome: "success", updated: 1, changed: 1, errors: [] });
    const { POST } = await import("@/app/api/refresh/route");
    const { revalidateTag } = await import("next/cache");
    const response = await POST(
      new Request("http://unit.test/api/refresh", { method: "POST" }),
      undefined,
    );
    expect(response.status).toBe(200);
    const tags = vi.mocked(revalidateTag).mock.calls.map(([tag]) => tag);
    expect(tags).toContain("accounts:user-1");
    expect(tags).not.toContain("holding-costs:user-1");
    expect(tags).not.toContain("holding-costs");
  });

  it("reports failed symbols independently of provider error messages", async () => {
    Object.assign(h.priceResult, {
      outcome: "partial_success",
      updated: 3,
      failed: 2,
      failedHoldings: 1,
    });
    const { POST } = await import("@/app/api/refresh/route");
    const response = await POST(
      new Request("http://unit.test/api/refresh", { method: "POST" }),
      undefined,
    );
    const { data } = await response.json();
    expect(data.prices).toMatchObject({
      updated: 3,
      failed: 2,
      failedHoldings: 1,
      outcome: "partial_success",
    });
    expect(data.prices).not.toHaveProperty("errors");
  });

  it("requests identifier-redacted price work for Demo refresh", async () => {
    h.principal = {
      kind: "demo",
      userId: "user-1",
      expiresAt: new Date("2026-08-02T00:00:00.000Z"),
    };
    const { refreshPricesForUser } = await import("@/lib/services/price-service");
    const { refreshExchangeRates } = await import("@/lib/services/exchange-rate-service");
    const { POST } = await import("@/app/api/refresh/route");

    const response = await POST(
      new Request("http://unit.test/api/refresh", { method: "POST" }),
      undefined,
    );

    expect(response.status).toBe(200);
    expect(refreshPricesForUser).toHaveBeenCalledWith("user-1", {
      redactIdentifiers: true,
    });
    expect(refreshExchangeRates).toHaveBeenCalledWith("USD", {
      redactIdentifiers: true,
    });
  });

  it("preserves the formal refresh call without redaction", async () => {
    const { refreshPricesForUser } = await import("@/lib/services/price-service");
    const { refreshExchangeRates } = await import("@/lib/services/exchange-rate-service");
    const { POST } = await import("@/app/api/refresh/route");

    await POST(new Request("http://unit.test/api/refresh", { method: "POST" }), undefined);

    expect(refreshPricesForUser).toHaveBeenCalledWith("user-1", {
      redactIdentifiers: false,
    });
    expect(refreshExchangeRates).toHaveBeenCalledWith("USD", {
      redactIdentifiers: false,
    });
  });
});
