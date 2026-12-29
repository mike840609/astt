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

async function getCachedAnalysisInputs(userId: string, baseCurrency: string) {
  const cached = await unstable_cache(
    async () => {
      const inputs = await loadAnalysisInputs(userId, baseCurrency);
      // Next skips data-cache entries over 2 MiB, including the JSON envelope
      // around the serialized body. Compress only large histories and leave
      // room for escaping. Keep every account value and every decimal intact.
      const json = JSON.stringify(inputs);
      if (Buffer.byteLength(json) < 1024 * 1024) return inputs;
      const compressed = await compress(json, { level: constants.Z_BEST_SPEED });
      return compressed.toString("base64");
    },
    ["analysis-inputs-3", userId, baseCurrency],
    analysisCacheOptions(userId),
  )();
  if (typeof cached !== "string") return cached;
  const json = await decompress(Buffer.from(cached, "base64"));
  return JSON.parse(json.toString()) as Awaited<ReturnType<typeof loadAnalysisInputs>>;
}

export async function getCachedAnalysisPayload(
  userId: string,
  baseCurrency: string,
): Promise<AnalysisPayload> {
  const { snapshots, rawHistory, accountCashFlow, investmentCostBasis, cacheFillAt } =
    await getCachedAnalysisInputs(userId, baseCurrency);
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
  const { snapshots, rawHistory, accountCashFlow, cacheFillAt } = await getCachedAnalysisInputs(
    userId,
    baseCurrency,
  );
  const now = new Date(cacheFillAt);

  return unstable_cache(
    async () => computeAnalysisRangeSeries(snapshots, rawHistory, accountCashFlow, range, now),
    ["analysis-range-series", userId, baseCurrency, cacheFillAt, range],
    analysisCacheOptions(userId),
  )();
}
