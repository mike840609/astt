import "server-only";
import { promisify } from "node:util";
import { deflateRaw, inflateRaw, constants } from "node:zlib";
import { unstable_cache } from "next/cache";
import {
  getAccountCashFlowRows,
  getAnalysisHistory,
  getUnpaidHoldingChanges,
} from "@/lib/services/history-service";
import { getInvestmentCostBasisSummary } from "@/lib/services/investment-cost-basis-service";
import { computeAnalysisRangeSeries } from "@/lib/services/analysis-series-service";
import { pickDefaultRange, type RangeLabel } from "@/lib/analysis-range";
import type { AnalysisPayload, AnalysisPayloadMeta } from "@/lib/analysis-contract";

// Inputs and every range derived from them share the same invalidation rules.
// Batch postings, FX and prices can change independently of a user's edits.
function analysisCacheOptions(userId: string) {
  return {
    revalidate: 300,
    tags: [
      "net-worth",
      "snapshots",
      "exchange-rates",
      "prices",
      "accounts",
      `history:${userId}`,
      `accounts:${userId}`,
    ],
  };
}

async function loadAnalysisInputs(userId: string, baseCurrency: string) {
  // Also versions derived range entries so a new input fill cannot reuse them.
  const cacheFillAt = new Date().toISOString();
  const [{ snapshots, rawHistory }, unpaidHoldingChanges, accountCashFlow, investmentCostBasis] =
    await Promise.all([
      getAnalysisHistory(userId, baseCurrency),
      getUnpaidHoldingChanges(userId),
      getAccountCashFlowRows(userId, baseCurrency),
      getInvestmentCostBasisSummary(userId, baseCurrency),
    ]);

  return {
    snapshots,
    rawHistory: { ...rawHistory, unpaidHoldingChanges },
    accountCashFlow,
    investmentCostBasis,
    cacheFillAt,
  };
}

const compress = promisify(deflateRaw);
const decompress = promisify(inflateRaw);

// Reserve space for the Next data cache's outer JSON envelope. Plain JSON
// may double in size when escaped, whereas Base64 needs no further escaping.
const MAX_CACHE_BODY = 2 * 1024 * 1024 - 4096;
type AnalysisInputs = Awaited<ReturnType<typeof loadAnalysisInputs>>;

async function getCachedAnalysisInputs(userId: string, baseCurrency: string) {
  let filled: { body: string | null; inputs: AnalysisInputs } | undefined;
  const cached = await unstable_cache(
    async () => {
      const inputs = await loadAnalysisInputs(userId, baseCurrency);
      const json = JSON.stringify(inputs);
      if (Buffer.byteLength(json) < MAX_CACHE_BODY / 2) return inputs;

      const compressed = await compress(json, { level: constants.Z_BEST_SPEED });
      // If the payload still won't fit, cache a small bypass marker for this
      // fill's lifetime. Avoid retrying an impossible write on every read.
      const body =
        4 * Math.ceil(compressed.length / 3) <= MAX_CACHE_BODY
          ? compressed.toString("base64")
          : null;
      filled = { body, inputs };
      return body;
    },
    ["analysis-inputs-3", userId, baseCurrency],
    analysisCacheOptions(userId),
  )();
  // Avoid inflating the value we just packed. When serving stale data during
  // a background refresh, only reuse a fill that matches the returned value.
  if (cached === null) {
    return {
      inputs: filled?.inputs ?? (await loadAnalysisInputs(userId, baseCurrency)),
      cacheable: false,
    };
  }
  if (typeof cached !== "string") return { inputs: cached, cacheable: true };
  if (filled?.body === cached) return { inputs: filled.inputs, cacheable: true };
  const json = await decompress(Buffer.from(cached, "base64"));
  return { inputs: JSON.parse(json.toString()) as AnalysisInputs, cacheable: true };
}

export async function getCachedAnalysisPayload(
  userId: string,
  baseCurrency: string,
): Promise<AnalysisPayload> {
  const { inputs } = await getCachedAnalysisInputs(userId, baseCurrency);
  const { snapshots, rawHistory, accountCashFlow, investmentCostBasis, cacheFillAt } = inputs;
  // One clock reading for the whole fill: the default range and its series must
  // agree on "now", even when a fill straddles midnight.
  const now = new Date(cacheFillAt);
  const defaultRange = pickDefaultRange(snapshots, now);

  return {
    seriesByRange: {
      [defaultRange]: computeAnalysisRangeSeries(
        snapshots,
        rawHistory,
        accountCashFlow,
        defaultRange,
        now,
      ),
    },
    investmentCostBasis,
    snapshots,
    meta: {
      defaultRange,
    } satisfies AnalysisPayloadMeta,
  };
}

export async function getCachedAnalysisRangeSeries(
  userId: string,
  baseCurrency: string,
  range: RangeLabel,
) {
  const { inputs, cacheable } = await getCachedAnalysisInputs(userId, baseCurrency);
  const { snapshots, rawHistory, accountCashFlow, cacheFillAt } = inputs;
  const now = new Date(cacheFillAt);
  const compute = async () =>
    computeAnalysisRangeSeries(snapshots, rawHistory, accountCashFlow, range, now);
  // Bypassed inputs get a new timestamp per request. A derived entry keyed
  // to one of those timestamps could never be reused.
  if (!cacheable) return compute();

  return unstable_cache(
    compute,
    ["analysis-range-series", userId, baseCurrency, cacheFillAt, range],
    analysisCacheOptions(userId),
  )();
}
