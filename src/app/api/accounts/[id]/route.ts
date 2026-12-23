import { revalidateTag } from "next/cache";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { prisma } from "@/lib/prisma";
import { updateAccountSchema } from "@/lib/validators";
import { isCategoryOfType } from "@/lib/enums";
import { ok, failure, validationError } from "@/lib/api-responses";
import { withAuth } from "@/lib/api-handler";
import { stampAccountTypes } from "@/lib/services/snapshot-service";

type IdCtx = { params: Promise<{ id: string }> };

function invalidateUserCaches(userId: string) {
  revalidateTag(`accounts:${userId}`, { expire: 0 });
  revalidateTag(`net-worth:${userId}`, { expire: 0 });
  revalidateTag(`history:${userId}`, { expire: 0 });
}

class StaleAccountError extends Error {}

export const GET = withAuth<IdCtx>(
  async (_request, { params }, userId) => {
    const { id } = await params;
    const account = await prisma.account.findUnique({
      where: { id, userId },
      include: { holdings: { where: { quantity: { gt: 0 } } } },
    });
    if (!account) return failure("Not found", 404);
    return ok(account);
  },
  { demo: "allow" },
);

export const PATCH = withAuth<IdCtx>(
  async (request, { params }, userId) => {
    const { id } = await params;
    const body = await request.json();
    const parsed = updateAccountSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);

    const existingAccount = await prisma.account.findUnique({ where: { id, userId } });
    if (!existingAccount) return failure("Not found", 404);

    // `currency` is immutable via PATCH — updateAccountSchema rejects it
    // (z.never()): cash transactions store no currency of their own, so a
    // currency change would silently re-denominate all history (#557, #563).
    // `type` can be corrected (#733 revisited): history takes each account's sign
    // from its live type, so a card entered as an asset turns into a debt in the
    // past as well, which is what the edit form says it does.
    const { note, occurrenceDate, ...accountData } = parsed.data;

    let sortOrder: number | undefined;
    if (accountData.type !== undefined || accountData.category !== undefined) {
      const type = accountData.type ?? existingAccount.type;
      const category = accountData.category ?? existingAccount.category;
      if (!isCategoryOfType(category, type)) {
        return failure("Category does not match the account type", 400);
      }
      // Holdings are assets. Sold-out ones count too: they are still part of the
      // values in past snapshots. A bank account's page would hide held ones.
      const holdings = { where: category === "BANK" ? { quantity: { gt: 0 } } : {} };
      const { _count } = await prisma.account.findUniqueOrThrow({
        where: { id, userId },
        select: { _count: { select: { holdings, recurringInvestments: true } } },
      });
      if (
        (type === "LIABILITY" || category === "BANK") &&
        _count.holdings + _count.recurringInvestments > 0
      ) {
        return failure("An account with holdings cannot be a debt or a bank account", 409, {
          code: "ACCOUNT_HAS_HOLDINGS",
        });
      }
      if (type !== existingAccount.type) {
        const last = await prisma.account.aggregate({
          where: { userId, type, isActive: true },
          _max: { sortOrder: true },
        });
        sortOrder = (last._max.sortOrder ?? -1) + 1;
      }
    }

    // A manual balance edit logs the difference as an EDIT cash transaction. The
    // diff must be measured against the balance we actually write over, so the
    // write is guarded on that prior balance: if a concurrent cash mutation moved
    // it between our read and the commit, we reject with 409 rather than letting
    // the EDIT row desync from the stored cashBalance.
    const nextBalance = accountData.cashBalance;
    const balanceChanging =
      nextBalance !== undefined && !new Decimal(nextBalance).equals(existingAccount.cashBalance);

    let account;
    try {
      account = await prisma.$transaction(async (tx) => {
        if (!balanceChanging) {
          return tx.account.update({
            where: { id, userId },
            data: { ...accountData, sortOrder },
          });
        }

        const diff = new Decimal(nextBalance!).minus(existingAccount.cashBalance);
        await tx.cashTransaction.create({
          data: {
            accountId: id,
            type: "EDIT",
            amount: diff,
            note: note || `Manual balance update (${diff.isNegative() ? "" : "+"}${diff})`,
            // Calendar day the user says the cash flow happened (#500) — same
            // UTC-midnight convention as the recurring-cash materialization.
            ...(occurrenceDate !== undefined && {
              occurrenceDate: new Date(`${occurrenceDate}T00:00:00.000Z`),
            }),
          },
        });

        const result = await tx.account.updateMany({
          where: { id, userId, cashBalance: existingAccount.cashBalance },
          data: { ...accountData, sortOrder },
        });
        if (result.count !== 1) {
          throw new StaleAccountError();
        }

        return tx.account.findUniqueOrThrow({ where: { id } });
      });
    } catch (error) {
      if (error instanceof StaleAccountError) {
        return failure("Account changed while updating; please retry", 409);
      }
      throw error;
    }

    invalidateUserCaches(userId);
    if (accountData.isActive !== undefined) revalidateTag(`holding-costs:${userId}`, { expire: 0 });
    return ok(account);
  },
  { demo: "allow" },
);

export const DELETE = withAuth<IdCtx>(
  async (_request, { params }, userId) => {
    const { id } = await params;
    // Ownership folded into the write (mirrors the holdings / recurring DELETE
    // pattern) so a missing or non-owned account returns 404 instead of throwing
    // an unhandled P2025 -> 500.
    const { count } = await prisma.$transaction(async (tx) => {
      await stampAccountTypes(tx, userId, [id]);
      return tx.account.deleteMany({ where: { id, userId } });
    });
    if (count === 0) return failure("Not found", 404);
    invalidateUserCaches(userId);
    return ok({ ok: true });
  },
  { demo: "allow" },
);
