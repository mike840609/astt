import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import pg from "pg";

// Buying from and selling into an account's cash, through the real routes:
// shares, cash and the ledger row must always move together.
const url = new URL(process.env.DATABASE_URL ?? "");
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  !url.pathname.endsWith("_asset_tracker_test")
) {
  throw new Error("Integration tests require a local *_asset_tracker_test database");
}
const pool = new pg.Pool({ connectionString: url.href });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
// Real currencies no other integration test stores a rate for.
const RATES = [
  { fromCurrency: "USD", toCurrency: "THB", rate: 32.5 },
  { fromCurrency: "THB", toCurrency: "USD", rate: 1 / 32.5 },
];
let userId: string;
let accountId: string;

vi.doMock("next/cache", () => ({ revalidateTag: () => {} }));
vi.doMock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: () => {},
}));
vi.doMock("@/lib/prisma", () => ({ prisma }));
vi.doMock("@/lib/api-handler", () => ({
  withAuth: (handler: (...args: unknown[]) => Promise<Response>) => (req: Request, ctx: unknown) =>
    handler(req, ctx, userId, { kind: "formal", userId }),
}));

let holdings: typeof import("@/app/api/accounts/[id]/holdings/route");
let sellRoute: typeof import("@/app/api/accounts/[id]/holdings/sell/route");
let transaction: typeof import("@/app/api/accounts/[id]/transactions/[transactionId]/route");
let transactionList: typeof import("@/app/api/accounts/[id]/transactions/route");

beforeAll(async () => {
  holdings = await import("@/app/api/accounts/[id]/holdings/route");
  sellRoute = await import("@/app/api/accounts/[id]/holdings/sell/route");
  transaction = await import("@/app/api/accounts/[id]/transactions/[transactionId]/route");
  transactionList = await import("@/app/api/accounts/[id]/transactions/route");
  await prisma.exchangeRate.createMany({ data: RATES, skipDuplicates: true });
});
beforeEach(async () => {
  const user = await prisma.user.create({
    data: { email: `trades-${crypto.randomUUID()}@unit.test` },
  });
  userId = user.id;
  accountId = await newAccount("USD", 1000);
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: "trades-" } } });
  await prisma.exchangeRate.deleteMany({
    where: { OR: RATES.map(({ fromCurrency, toCurrency }) => ({ fromCurrency, toCurrency })) },
  });
  await prisma.$disconnect();
  await pool.end();
});

async function newAccount(currency: string, cashBalance: number) {
  const account = await prisma.account.create({
    data: { userId, name: "Broker", type: "ASSET", category: "BROKERAGE", currency, cashBalance },
  });
  return account.id;
}
const request = (method: string, body?: unknown) =>
  new Request("http://test", {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
const ctx = (extra = {}) => ({ params: Promise.resolve({ id: accountId, ...extra }) }) as never;
const stock = {
  symbol: "ACME",
  name: "Acme",
  assetType: "STOCK",
  currency: "USD",
  quantity: 4,
  unitPrice: 100,
};
const buy = (body: object = {}) =>
  holdings.POST(request("POST", { ...stock, payFromCash: true, ...body }), ctx());
const sell = (body: object) => sellRoute.POST(request("POST", body), ctx());
const editRow = (id: string, body: object) =>
  transaction.PATCH(request("PATCH", { id, ...body }), ctx({ transactionId: id }));
const deleteRow = (id: string) => transaction.DELETE(request("DELETE"), ctx({ transactionId: id }));

async function state() {
  const account = await prisma.account.findUniqueOrThrow({
    where: { id: accountId },
    include: {
      unpaidHoldingChanges: true,
      holdings: { include: { transactions: { orderBy: { createdAt: "asc" } } } },
    },
  });
  const holding = account.holdings[0];
  return {
    cash: Number(account.cashBalance),
    unpaid: account.unpaidHoldingChanges.length,
    quantity: holding ? Number(holding.quantity) : null,
    holdingId: holding?.id,
    rows: (holding?.transactions ?? []).map((t) => ({
      id: t.id,
      type: t.type,
      quantity: Number(t.quantity),
      unitPrice: t.unitPrice === null ? null : Number(t.unitPrice),
      cashDebit: t.cashDebit === null ? null : Number(t.cashDebit),
    })),
  };
}

describe("buying", () => {
  it("takes the cost from the account's cash and stores it on the row", async () => {
    expect((await buy()).status).toBe(201);
    expect(await state()).toMatchObject({
      cash: 600,
      quantity: 4,
      rows: [{ type: "BUY", quantity: 4, cashDebit: 400 }],
    });
  });

  it("leaves the cash alone and stores no debit without the flag", async () => {
    expect((await buy({ payFromCash: false })).status).toBe(201);
    expect((await buy({ payFromCash: undefined })).status).toBe(201);
    const { cash, rows } = await state();
    expect(cash).toBe(1000);
    expect(rows.map((r) => r.cashDebit)).toEqual([null, null]);
  });

  it("converts into the account currency", async () => {
    accountId = await newAccount("THB", 20_000);
    expect((await buy({ quantity: 1.5 })).status).toBe(201);
    expect(await state()).toMatchObject({ cash: 15_125, rows: [{ cashDebit: 4875 }] });
  });

  it("counts 100 shares per option contract", async () => {
    const option = {
      assetType: "OPTION",
      symbol: "ACME300118C00100000",
      quantity: 2,
      unitPrice: 3,
    };
    expect((await buy(option)).status).toBe(201);
    expect(await state()).toMatchObject({ cash: 400, rows: [{ cashDebit: 600 }] });
  });

  it("may overdraw the account, which the form confirms first", async () => {
    expect((await buy({ quantity: 11 })).status).toBe(201);
    expect((await state()).cash).toBe(-100);
  });

  it.each([
    ["the price is missing", { unitPrice: undefined }],
    ["the exchange rate is unknown", { currency: "ISK" }],
  ])("writes nothing when %s", async (_name, body) => {
    expect((await buy(body)).status).toBe(400);
    expect(await state()).toMatchObject({ cash: 1000, quantity: null });
  });

  it("writes nothing when the stored holding has another currency", async () => {
    await buy();
    expect((await buy({ currency: "THB" })).status).toBe(409);
    expect(await state()).toMatchObject({ cash: 600, quantity: 4 });
  });
});

describe("selling", () => {
  beforeEach(async () => {
    await buy();
  });

  it("adds the proceeds to the cash and records them as a negative debit", async () => {
    const { holdingId: id } = await state();
    expect((await sell({ id, quantity: 1, unitPrice: 150 })).status).toBe(200);
    expect(await state()).toMatchObject({
      cash: 750,
      quantity: 3,
      rows: [{ type: "BUY" }, { type: "SELL", quantity: 1, cashDebit: -150 }],
    });
  });

  it("records no cash when the money went elsewhere", async () => {
    const { holdingId: id } = await state();
    await sell({ id, quantity: 1, unitPrice: 150, toCash: false });
    expect(await state()).toMatchObject({
      cash: 600,
      quantity: 3,
      rows: [{}, { type: "SELL", cashDebit: null }],
    });
  });

  it("keeps the row and its history at zero, and buying again continues it", async () => {
    const { holdingId: id } = await state();
    await sell({ id, quantity: 4, unitPrice: 100 });
    expect(await state()).toMatchObject({ cash: 1000, quantity: 0, holdingId: id });
    const listed = await holdings.GET(request("GET"), ctx());
    expect((await listed.json()).data).toEqual([]);

    await buy({ quantity: 2 });
    const after = await state();
    expect(after).toMatchObject({ cash: 800, quantity: 2, holdingId: id });
    expect(after.rows).toHaveLength(3);
  });

  it("rejects more than is held, unknown holdings and bad numbers", async () => {
    const { holdingId: id } = await state();
    expect((await sell({ id, quantity: 4.00000001, unitPrice: 1 })).status).toBe(400);
    expect((await sell({ id, quantity: 0, unitPrice: 1 })).status).toBe(400);
    expect((await sell({ id, quantity: 1, unitPrice: 0 })).status).toBe(400);
    expect((await sell({ id: "nope", quantity: 1, unitPrice: 1 })).status).toBe(404);
    expect(await state()).toMatchObject({ cash: 600, quantity: 4 });
  });

  it("sells every last fraction of an amount too long for a double", async () => {
    const { holdingId: id } = await state();
    await prisma.$executeRaw`UPDATE "Holding" SET quantity = 123456789012.12345678 WHERE id = ${id}`;
    const { quantity } = await state();
    expect((await sell({ id, quantity, unitPrice: 0.01, toCash: false })).status).toBe(200);
    const stored = await prisma.holding.findUniqueOrThrow({ where: { id } });
    expect(stored.quantity.isZero()).toBe(true);
  });

  it("does not sell from another user's account", async () => {
    const { holdingId: id } = await state();
    const owner = userId;
    userId = (
      await prisma.user.create({ data: { email: `trades-${crypto.randomUUID()}@unit.test` } })
    ).id;
    expect((await sell({ id, quantity: 1, unitPrice: 1 })).status).toBe(404);
    userId = owner;
    expect(await state()).toMatchObject({ cash: 600, quantity: 4 });
  });

  it("never sells the same shares twice at once", async () => {
    const { holdingId: id } = await state();
    const statuses = await Promise.all(
      [1, 2, 3].map(async () => (await sell({ id, quantity: 4, unitPrice: 100 })).status),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    const after = await state();
    expect(after).toMatchObject({ cash: 1000, quantity: 0 });
    expect(after.rows).toHaveLength(2);
  });

  it("writes nothing when the exchange rate is unknown", async () => {
    const { holdingId: id } = await state();
    await prisma.account.update({ where: { id: accountId }, data: { currency: "ISK" } });
    expect((await sell({ id, quantity: 1, unitPrice: 1 })).status).toBe(400);
    expect(await state()).toMatchObject({ cash: 600, quantity: 4 });
  });
});

describe("changing a transaction that moved cash", () => {
  it("moves the stored amount back when a purchase is deleted", async () => {
    await buy();
    const { rows } = await state();
    expect((await deleteRow(rows[0].id)).status).toBe(200);
    expect(await state()).toMatchObject({ cash: 1000, quantity: 0, rows: [] });
  });

  it("takes the proceeds out again when a sale is deleted", async () => {
    await buy();
    await sell({ id: (await state()).holdingId, quantity: 2, unitPrice: 150 });
    const { rows } = await state();
    expect((await deleteRow(rows[1].id)).status).toBe(200);
    expect(await state()).toMatchObject({ cash: 600, quantity: 4 });
  });

  it("scales the cash with the quantity of a purchase and of a sale", async () => {
    await buy();
    const bought = (await state()).rows[0];
    await editRow(bought.id, { quantity: 5 });
    expect(await state()).toMatchObject({ cash: 500, quantity: 5, rows: [{ cashDebit: 500 }] });

    await sell({ id: (await state()).holdingId, quantity: 2, unitPrice: 150 });
    const sold = (await state()).rows[1];
    await editRow(sold.id, { quantity: 1 });
    expect(await state()).toMatchObject({
      cash: 650,
      quantity: 4,
      rows: [{}, { cashDebit: -150 }],
    });
  });

  it("refuses to change its type, but not its note or date", async () => {
    await buy();
    const { rows } = await state();
    expect((await editRow(rows[0].id, { type: "SELL" })).status).toBe(400);
    expect(
      (await editRow(rows[0].id, { note: "x", createdAt: "2026-01-02T00:00:00.000Z" })).status,
    ).toBe(200);
    expect(await state()).toMatchObject({ cash: 600, quantity: 4 });
  });

  it("leaves the cash alone for a row that moved none", async () => {
    await buy({ payFromCash: false });
    const { rows } = await state();
    await editRow(rows[0].id, { quantity: 3 });
    await deleteRow(rows[0].id);
    expect(await state()).toMatchObject({ cash: 1000, quantity: 0 });
  });
});

describe("correcting a price", () => {
  it("moves the difference for a purchase paid from cash, and a delete returns it all", async () => {
    await buy();
    const [{ id }] = (await state()).rows;
    expect((await editRow(id, { unitPrice: 125 })).status).toBe(200);
    expect(await state()).toMatchObject({
      cash: 500,
      quantity: 4,
      unpaid: 0,
      rows: [{ unitPrice: 125, cashDebit: 500 }],
    });

    expect((await editRow(id, { unitPrice: 50, quantity: 2 })).status).toBe(200);
    expect(await state()).toMatchObject({ cash: 900, quantity: 2, rows: [{ cashDebit: 100 }] });

    expect((await deleteRow(id)).status).toBe(200);
    expect(await state()).toMatchObject({ cash: 1000, quantity: 0, unpaid: 0 });
  });

  it("keeps the exchange rate of the purchase", async () => {
    accountId = await newAccount("THB", 20_000);
    await buy({ quantity: 1 });
    const { cash, rows } = await state();
    await editRow(rows[0].id, { unitPrice: 200 });
    expect((await state()).cash).toBe(20_000 - 2 * (20_000 - cash));
  });

  it("moves the difference for a sale, the other way round", async () => {
    await buy();
    await sell({ id: (await state()).holdingId, quantity: 2, unitPrice: 150 });
    const { id } = (await state()).rows[1];
    expect((await editRow(id, { unitPrice: 160 })).status).toBe(200);
    expect(await state()).toMatchObject({
      cash: 920,
      quantity: 2,
      unpaid: 0,
      rows: [{}, { unitPrice: 160, cashDebit: -320 }],
    });
  });

  it("only changes the price of a purchase and a sale without cash", async () => {
    await buy({ payFromCash: false });
    await sell({ id: (await state()).holdingId, quantity: 2, unitPrice: 150, toCash: false });
    const { rows, unpaid } = await state();
    expect(unpaid).toBe(2);
    for (const { id } of rows) {
      expect((await editRow(id, { unitPrice: 90 })).status).toBe(200);
    }
    // The account is worth what it was, so there is no money in or out to record.
    expect(await state()).toMatchObject({
      cash: 1000,
      quantity: 2,
      unpaid: 2,
      rows: [
        { unitPrice: 90, cashDebit: null },
        { unitPrice: 90, cashDebit: null },
      ],
    });
    expect((await editRow(rows[0].id, { unitPrice: 95, quantity: 5 })).status).toBe(200);
    expect(await state()).toMatchObject({ cash: 1000, quantity: 3, unpaid: 3 });
  });
});

describe("a stock split", () => {
  const split = async () => {
    await buy();
    const { holdingId: id } = await state();
    await holdings.PATCH(request("PATCH", { id, quantity: 8, isSplit: true }), ctx());
    return (await state()).rows[1].id;
  };

  it("can be corrected and deleted without moving cash or counting as money", async () => {
    const id = await split();
    expect((await editRow(id, { quantity: 2 })).status).toBe(200);
    expect(await state()).toMatchObject({ cash: 600, quantity: 6, unpaid: 0 });
    expect((await deleteRow(id)).status).toBe(200);
    expect(await state()).toMatchObject({ cash: 600, quantity: 4, unpaid: 0 });
  });

  it("keeps its type, and the list says so", async () => {
    const id = await split();
    expect((await editRow(id, { type: "BUY" })).status).toBe(400);

    const response = await transactionList.GET(new Request("http://test"), ctx());
    const { transactions } = (await response.json()).data;
    const rows = transactions.map(({ type, movesCash, typeLocked }: Record<string, unknown>) => ({
      type,
      movesCash,
      typeLocked,
    }));
    expect(rows).toEqual([
      { type: "EDIT", movesCash: false, typeLocked: true },
      { type: "BUY", movesCash: true, typeLocked: true },
    ]);
  });
});

it("keeps trades and the cash of a debt account apart", async () => {
  await prisma.account.update({ where: { id: accountId }, data: { type: "LIABILITY" } });
  expect((await buy()).status).toBe(400);
  await buy({ payFromCash: false });
  const { holdingId: id } = await state();
  expect((await sell({ id, quantity: 1, unitPrice: 1 })).status).toBe(400);
  expect((await sell({ id, quantity: 1, unitPrice: 1, toCash: false })).status).toBe(200);
  expect((await state()).cash).toBe(1000);
});

describe("editing the quantity", () => {
  it("records a split as explained, and any other edit as not", async () => {
    await buy();
    const { holdingId: id } = await state();
    const edit = (body: object) => holdings.PATCH(request("PATCH", { id, ...body }), ctx());

    expect((await edit({ quantity: 8, isSplit: true })).status).toBe(200);
    expect((await edit({ quantity: 9 })).status).toBe(200);
    expect(await state()).toMatchObject({
      cash: 600,
      quantity: 9,
      rows: [{}, { type: "EDIT", quantity: 4, cashDebit: 0 }, { type: "EDIT", cashDebit: null }],
    });
  });
});
