// Yahoo returns the US Nasdaq listing tier. Keep the original exchange in
// quote and portfolio data, but use the same badge as imported NASDAQ entries.
export function exchangeLabel(exchange: string): string {
  return /^nasdaq(?:gs|gm|cm)?$/i.test(exchange.trim()) ? "NASDAQ" : exchange;
}
