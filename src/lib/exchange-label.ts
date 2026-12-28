// Yahoo can return the US Nasdaq listing tier, full name, or market code.
// Keep raw exchanges intact for quote storage and calendar classification.
export const US_NASDAQ_EXCHANGES: ReadonlySet<string> = new Set([
  "nasdaqgs",
  "nasdaqcm",
  "nasdaqgm",
  "ncm",
  "ngm",
  "nasdaq",
  "nasdaq global select market",
  "nasdaq capital market",
  "nasdaq global market",
  "nms",
]);

export function exchangeLabel(exchange: string): string {
  return US_NASDAQ_EXCHANGES.has(exchange.trim().toLowerCase()) ? "NASDAQ" : exchange;
}
