import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  account: null as { id: string; type?: string } | null,
  goal: {
    id: "goal1",
    userId: "user1",
    name: "Brokerage target",
    targetAmount: 1000,
    targetCurrency: "USD",
    targetDate: null,
    scope: "ACCOUNT",
    scopeRefId: "acc1",
    sortOrder: 0,
  },
  principal: { kind: "formal" as const, userId: "user1" } as
    | { kind: "formal"; userId: string }
    | { kind: "demo"; userId: string; expiresAt: Date },
  goalIds: ["goal1", "goal2"],
  revalidateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidateTag: h.revalidateTag,
}));

vi.mock("@/lib/api-handler", () => ({
  withAuth:
    (
      handler: (
        req: Request,
        ctx: unknown,
        userId: string,
        principal: typeof h.principal,
      ) => Promise<Response>,
    ) =>
    (req: Request, ctx: unknown) =>
      handler(req, ctx, "user1", h.principal),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    account: {
      findUnique: vi.fn(async () => h.account),
    },
    goal: {
      aggregate: vi.fn(async () => ({ _max: { sortOrder: null } })),
      create: vi.fn(async () => h.goal),
      findUnique: vi.fn(async () => h.goal),
      findMany: vi.fn(async () => h.goalIds.map((id) => ({ id }))),
      update: vi.fn(async () => h.goal),
    },
    netWorthSnapshot: {
      findUnique: vi.fn(async () => ({ userId: "user1" })),
      update: vi.fn(async () => ({})),
    },
    $transaction: vi.fn(async (operations: Array<Promise<unknown>>) => Promise.all(operations)),
  },
}));

const jsonRequest = (body: Record<string, unknown>, method = "POST") =>
  new Request("http://unit.test/api/goals", {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

describe("goals route account scope validation", () => {
  beforeEach(() => {
    h.account = null;
    h.principal = { kind: "formal", userId: "user1" };
    h.goalIds = ["goal1", "goal2"];
    h.goal.scope = "ACCOUNT";
    h.goal.scopeRefId = "acc1";
    vi.clearAllMocks();
  });

  const create = async (scope: string, scopeRefId: string | null) => {
    const { POST } = await import("@/app/api/goals/route");
    const body = { name: "Goal", targetAmount: 1000, targetCurrency: "USD", scope, scopeRefId };
    return (await POST(jsonRequest(body), undefined)).status;
  };
  const update = async (body: Record<string, unknown>) => {
    const { PATCH } = await import("@/app/api/goals/[id]/route");
    const response = await PATCH(jsonRequest(body, "PATCH"), {
      params: Promise.resolve({ id: "goal1" }),
    });
    return response.status;
  };

  it("creates goals for assets only", async () => {
    h.account = { id: "acc1", type: "LIABILITY" };
    expect(await create("ACCOUNT", "acc1")).toBe(400);
    expect(await create("CATEGORY", "CREDIT_CARD")).toBe(400);
    expect(await create("CATEGORY", "LOAN")).toBe(400);
    expect(await create("CATEGORY", "MORTGAGE")).toBe(400);
    expect(await create("CATEGORY", null)).toBe(400);

    h.account = { id: "acc1", type: "ASSET" };
    expect(await create("ACCOUNT", "acc1")).toBe(201);
    expect(await create("CATEGORY", "BANK")).toBe(201);
    expect(await create("CATEGORY", "OTHER")).toBe(201);
  });

  it("does not let a goal switch to a debt", async () => {
    h.account = { id: "acc2", type: "LIABILITY" };
    expect(await update({ scopeRefId: "acc2" })).toBe(400);
    expect(await update({ scope: "CATEGORY", scopeRefId: "LOAN" })).toBe(400);
    expect(await update({ scope: "CATEGORY", scopeRefId: "BANK" })).toBe(200);
  });

  it("still edits a goal that already tracks a debt", async () => {
    h.account = { id: "acc1", type: "LIABILITY" };
    // The form repeats the saved scope.
    expect(await update({ name: "Renamed", scope: "ACCOUNT", scopeRefId: "acc1" })).toBe(200);
    h.goal.scope = "CATEGORY";
    h.goal.scopeRefId = "CREDIT_CARD";
    expect(await update({ name: "Renamed", scope: "CATEGORY", scopeRefId: "CREDIT_CARD" })).toBe(
      200,
    );
    expect(await update({ scopeRefId: "LOAN" })).toBe(400);
  });

  it("rejects creating an account-scoped goal for an unowned account", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { POST } = await import("@/app/api/goals/route");

    const response = await POST(
      jsonRequest({
        name: "Brokerage target",
        targetAmount: 1000,
        targetCurrency: "USD",
        scope: "ACCOUNT",
        scopeRefId: "acc1",
      }),
      undefined,
    );

    expect(response.status).toBe(400);
    expect(prisma.goal.create).not.toHaveBeenCalled();
  });

  it("rejects updating a goal to reference an unowned account", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { PATCH } = await import("@/app/api/goals/[id]/route");

    const response = await PATCH(jsonRequest({ scope: "ACCOUNT", scopeRefId: "acc1" }, "PATCH"), {
      params: Promise.resolve({ id: "goal1" }),
    });

    expect(response.status).toBe(400);
    expect(prisma.goal.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Demo",
      { kind: "demo" as const, userId: "user1", expiresAt: new Date("2026-08-02T00:00:00.000Z") },
      ["goals:user1"],
    ],
    ["formal", { kind: "formal" as const, userId: "user1" }, ["goals", "goals:user1"]],
  ])("scopes goal reorder invalidation for %s", async (_label, principal, expectedTags) => {
    h.principal = principal;
    const { PATCH } = await import("@/app/api/goals/reorder/route");

    const response = await PATCH(
      jsonRequest({ orderedIds: ["goal2", "goal1"] }, "PATCH"),
      undefined,
    );

    expect(response.status).toBe(200);
    expect(h.revalidateTag.mock.calls.map(([tag]) => tag)).toEqual(expectedTags);
  });

  it.each([
    [
      "Demo",
      { kind: "demo" as const, userId: "user1", expiresAt: new Date("2026-08-02T00:00:00.000Z") },
      ["history:user1"],
    ],
    ["formal", { kind: "formal" as const, userId: "user1" }, ["snapshots", "history:user1"]],
  ])("scopes snapshot annotation invalidation for %s", async (_label, principal, expectedTags) => {
    h.principal = principal;
    const { PATCH } = await import("@/app/api/snapshots/[id]/route");

    const response = await PATCH(jsonRequest({ note: "updated" }, "PATCH"), {
      params: Promise.resolve({ id: "snapshot1" }),
    });

    expect(response.status).toBe(200);
    expect(h.revalidateTag.mock.calls.map(([tag]) => tag)).toEqual(expectedTags);
  });
});
