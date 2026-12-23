/** Average buy price per share, and how many of the shares it is known for. */
export interface HoldingCost {
  average: number;
  quantity: number;
}

/** Unrealized gain of the shares with a known cost, in the currency of price and cost. */
export function holdingGain({
  price,
  multiplier,
  cost,
}: {
  price: number | null;
  multiplier: number;
  cost: HoldingCost | null;
}): { amount: number; ratio: number } | null {
  if (price === null || !cost) return null;
  const perShare = price - cost.average;
  return { amount: perShare * cost.quantity * multiplier, ratio: perShare / cost.average };
}

/** Change since the previous close as a ratio; null when either price is missing. */
export function dayChange(price: number | null, previousClose: number | null): number | null {
  if (price === null || !previousClose || previousClose < 0) return null;
  return price / previousClose - 1;
}
