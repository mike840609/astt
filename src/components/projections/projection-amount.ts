// Match the six fractional digits displayed on blur. Reject malformed or stale
// session data just as we would a draft, without turning it into a zero override.
export function parseProjectionAmount(value: string): number | null {
  if (!/^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/.test(value)) return null;
  const amount = Number(value);
  return amount < 1e15 ? amount : null;
}
