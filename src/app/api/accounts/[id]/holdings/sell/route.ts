import { revalidateTag } from "next/cache";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { prisma } from "@/lib/prisma";
import { sellHoldingSchema } from "@/lib/validators";
import { getFreshExchangeRates } from "@/lib/services/exchange-rate-service";
import { tradeCashAmount } from "@/lib/services/balance";
import { ok, failure, validationError } from "@/lib/api-responses";
import { withAuth } from "@/lib/api-handler";

class StaleHoldingError extends Error {}

/**
 * Sells part or all of a holding. The row stays at quantity 0 after selling
 * everything, so its transactions remain and buying again continues it.
 */
export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params }, userId) => {
    const { id: accountId } = await params;
    const parsed = sellHoldingSchema.safeParse(await request.json());
    if (!parsed.success) return validationError(parsed.error);
    const { id, unitPrice, toCash } = parsed.data;
    const holding = await prisma.holding.findFirst({
      where: { id, accountId, account: { userId } },
      include: { account: { select: { type: true, currency: true } } },
    });
    if (!holding) return failure("Not found", 404);
    // The client only knows the quantity as a double. When that is what it sent,
    // it means everything: sell the exact stored amount, leave no dust behind.
    const quantity =
      parsed.data.quantity === Number(holding.quantity)
        ? holding.quantity
        : new Decimal(parsed.data.quantity);
    if (quantity.gt(holding.quantity)) {
      return failure("Cannot sell more than the quantity held", 400);
    }

    let proceeds: Decimal | null = null;
    if (toCash) {
      if (holding.account.type !== "ASSET") {
        return failure("A debt account has no cash to add to", 400);
      }
      proceeds = tradeCashAmount(
        {
          quantity,
          unitPrice,
          multiplier: holding.assetType === "OPTION" ? (holding.contractMultiplier ?? 100) : 1,
          currency: holding.currency,
        },
        holding.account.currency,
        await getFreshExchangeRates(),
      );
      if (proceeds === null) {
        return failure(
          `No exchange rate from ${holding.currency} to ${holding.account.currency}`,
          400,
        );
      }
    }

    let updated;
    try {
      updated = await prisma.$transaction(async (tx) => {
        // Guarded on the quantity we read, like the PATCH route: two sales sent
        // at once must not both take the same shares.
        const result = await tx.holding.updateMany({
          where: { id, quantity: holding.quantity },
          data: { quantity: { decrement: quantity } },
        });
        if (result.count !== 1) throw new StaleHoldingError();

        await tx.holdingTransaction.create({
          data: {
            holdingId: id,
            type: "SELL",
            quantity,
            unitPrice,
            ...(proceeds !== null && { cashDebit: proceeds.negated() }),
          },
        });
        if (proceeds !== null) {
          await tx.account.update({
            where: { id: accountId },
            data: { cashBalance: { increment: proceeds } },
          });
        } else {
          await tx.unpaidHoldingChange.create({ data: { accountId } });
        }
        return tx.holding.findUniqueOrThrow({ where: { id } });
      });
    } catch (error) {
      if (error instanceof StaleHoldingError) {
        return failure("Holding changed while selling; please retry", 409);
      }
      throw error;
    }

    for (const tag of ["accounts", "holding-costs", "net-worth", "history"]) {
      revalidateTag(`${tag}:${userId}`, { expire: 0 });
    }
    return ok(updated);
  },
  { demo: "allow" },
);
