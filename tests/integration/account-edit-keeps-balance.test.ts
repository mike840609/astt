import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import pg from "pg";

// An edit that does not send the balance must not write one.
const url = new URL(process.env.DATABASE_URL ?? "");
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  !url.pathname.endsWith("_asset_tracker_test")
) {
  throw new Error("Integration tests require a local *_asset_tracker_test database");
}
const pool = new pg.Pool({ connectionString: url.href });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
let userId: string;
let accountId: string;
let route: typeof import("@/app/api/accounts/[id]/route");

vi.doMock("next/cache", () => ({
  cacheTag: () => {},
  cacheLife: () => {},
  revalidateTag: () => {},
}));
vi.doMock("@/lib/prisma", () => ({ prisma }));
vi.doMock("@/lib/api-handler", () => ({
  withAuth: (handler: (...args: unknown[]) => Promise<Response>) => (req: Request, ctx: unknown) =>
    handler(req, ctx, userId, { kind: "formal", userId }),
}));

beforeAll(async () => {
  route = await import("@/app/api/accounts/[id]/route");
});
beforeEach(async () => {
  const email = `keep-${crypto.randomUUID()}@unit.test`;
  userId = (await prisma.user.create({ data: { email } })).id;
  accountId = (
    await prisma.account.create({
      data: {
        userId,
        name: "A",
        type: "ASSET",
        category: "BANK",
        currency: "USD",
        cashBalance: 5000,
      },
    })
  ).id;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: "keep-" } } });
  await prisma.$disconnect();
  await pool.end();
});

async function patch(body: object) {
  const request = new Request("http://test", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await route.PATCH(request, { params: Promise.resolve({ id: accountId }) });
  expect(response.status).toBe(200);
  const account = await prisma.account.findUniqueOrThrow({
    where: { id: accountId },
    include: { cashTransactions: true },
  });
  return { balance: Number(account.cashBalance), rows: account.cashTransactions.length };
}

describe("PATCH /api/accounts/[id]", () => {
  it.each([
    { name: "B" },
    { category: "OTHER" },
    { isActive: false },
    { isActive: true },
    { isPinned: true },
    { isPinned: false },
  ])("leaves the balance alone when only %o is sent", async (body) => {
    expect(await patch(body)).toEqual({ balance: 5000, rows: 0 });
  });

  it("still records a balance that is sent, also 0", async () => {
    expect(await patch({ cashBalance: 0 })).toEqual({ balance: 0, rows: 1 });
  });
});
