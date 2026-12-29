import "server-only";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";

// PriceCache.price and HoldingTransaction.unitPrice are both numeric(28,8).
// Round like PostgreSQL before using a provider quote for a buy. An invalid
// quote must never replace a usable cached price with zero.
function storedPrice(price: number): number | null {
  if (!Number.isFinite(price) || price <= 0 || price >= 1e20) return null;
  const rounded = new Decimal(price).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  return rounded.gt(0) ? rounded.toNumber() : null;
}

export function quoteForStorage<T extends { price: number; previousClose: number | null }>(
  quote: T,
) {
  const price = storedPrice(quote.price);
  if (price === null) return null;
  const previousClose = quote.previousClose == null ? null : storedPrice(quote.previousClose);
  return { ...quote, price, previousClose };
}
