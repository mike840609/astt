import "server-only";
import type { getYahooClient } from "./yahoo-client";

/** Bound one attempt, including time spent in Yahoo's queue. */
export async function quoteWithTimeout(
  yahoo: Awaited<ReturnType<typeof getYahooClient>>,
  symbols: string[],
  timeoutMs: number,
) {
  const controller = new AbortController();
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    const error = new Error("Yahoo Finance request timed out");
    timeout.reject(error);
    controller.abort(error);
  }, timeoutMs);

  // yahoo-finance2 also applies fetchOptions to its shared cookie and crumb
  // requests. Cancelling those can break unrelated callers. Use its per-call
  // fetch hook to cancel only the request carrying the quote's symbols.
  const transport = globalThis.fetch;
  const fetchQuote: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.searchParams.has("symbols")) return transport(input, init);

    // The SDK may only dispatch this request after the caller timed out.
    controller.signal.throwIfAborted();
    const original = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = original ? AbortSignal.any([original, controller.signal]) : controller.signal;
    return transport(input, { ...init, signal });
  };
  try {
    return await Promise.race([yahoo.quote(symbols, {}, { fetch: fetchQuote }), timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}
