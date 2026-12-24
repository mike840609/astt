import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ options: vi.fn() }));

vi.mock("@/lib/api-handler", () => ({ withAuth: (handler: unknown) => handler }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimitCheckWithPrune: () => null,
  rateLimitKeyForClientIp: () => "k",
}));
vi.mock("@/lib/services/yahoo-client", () => ({
  getYahooClient: async () => ({ options: h.options }),
}));

import { GET } from "@/app/api/options/chain/route";

const load = async () => {
  const get = GET as unknown as (request: Request) => Promise<Response>;
  const res = await get(new Request("http://localhost/api/options/chain?symbol=AAPL"));
  return ((await res.json()) as { data: { underlyingPrice: number | null } }).data;
};

describe("GET /api/options/chain", () => {
  beforeEach(() => h.options.mockReset());

  it("returns the current price of the underlying", async () => {
    h.options.mockResolvedValue({ quote: { regularMarketPrice: 334.2 }, expirationDates: [] });
    expect((await load()).underlyingPrice).toBe(334.2);
  });

  it.each([undefined, {}, { regularMarketPrice: 0 }, { regularMarketPrice: NaN }])(
    "returns null when the quote is %s",
    async (quote) => {
      h.options.mockResolvedValue({ quote, expirationDates: [] });
      expect((await load()).underlyingPrice).toBeNull();
    },
  );
});
