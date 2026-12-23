import { DocumentTitle } from "@/components/layout/document-title";
import { notFound } from "next/navigation";
import { AccountDetail } from "@/components/accounts/account-detail";
import { AccountsNavPanel } from "@/components/accounts/accounts-nav-panel";
import {
  getAccountDetail,
  getAccountPriceMap,
  type AccountPriceMap,
} from "@/lib/services/account-service";
import {
  fetchUserAccountsWithHoldings,
  getCachedNetWorthSummary,
} from "@/lib/services/net-worth-service";
import { getOrCreateSettings } from "@/lib/services/settings-service";
import { getHoldingCosts } from "@/lib/services/investment-cost-basis-service";
import { liabilityShare } from "@/lib/account-layout";
import { getSession } from "@/lib/auth-session";
import { getAllExchangeRates, ratesInto, resolveRate } from "@/lib/services/exchange-rate-service";
import { log } from "@/lib/logger";
import { getMessages } from "next-intl/server";
import { NextIntlClientProvider } from "next-intl";
import { pickMessages } from "@/lib/i18n-utils";

const CLIENT_NAMESPACES = [
  "accountDetail",
  "accountForm",
  "common",
  "categories",
  "transactionHistory",
  "recurring",
  "recurringCash",
  "recurringInvest",
  "holdingSearch",
  "quickAddHolding",
  "optionBuilder",
  "editHolding",
  "sellHolding",
];

async function AccountDetailContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Kick off all queries at their true dependency depth: rates/messages/session
  // are independent; the detail + accounts fetches chain off the session, and
  // the price map chains off the detail's symbols. One await resolves them all.
  const ratesP = getAllExchangeRates();
  const messagesP = getMessages();
  const sessionP = getSession();
  const detailP = sessionP.then((s) => (s?.user?.id ? getAccountDetail(s.user.id, id) : null));
  const allAccountsP = sessionP.then((s) =>
    s?.user?.id ? fetchUserAccountsWithHoldings(s.user.id) : [],
  );
  const priceMapP: Promise<AccountPriceMap> = detailP.then((d) =>
    d ? getAccountPriceMap(d.holdings.map((h) => h.symbol)) : {},
  );

  // Only a liability page shows its share of all debt.
  const debtShareP = Promise.all([sessionP, detailP]).then(async ([s, detail]) => {
    if (!s?.user?.id || detail?.type !== "LIABILITY") return null;
    const { baseCurrency } = await getOrCreateSettings(s.user.id);
    return liabilityShare(await getCachedNetWorthSummary(s.user.id, baseCurrency), id);
  });

  const costsP = Promise.all([sessionP, detailP]).then(([s, detail]) =>
    s?.user?.id && detail?.holdings.length ? getHoldingCosts(s.user.id, id) : {},
  );

  const [
    session,
    allRatesMap,
    messages,
    serialized,
    allAccounts,
    priceMap,
    debtShare,
    holdingCosts,
  ] = await Promise.all([
    sessionP,
    ratesP,
    messagesP,
    detailP,
    allAccountsP,
    priceMapP,
    debtShareP,
    costsP,
  ]);

  if (!session?.user?.id) notFound();
  if (!serialized) notFound();

  // Build rates map from bulk-loaded data. Render path is read-only
  // against ExchangeRate — missing pairs fall back to 1 (rates are warmed
  // by the daily cron and on-write hooks).
  const ratesMap: Record<string, number> = {};
  const warnedPairs = new Set<string>();

  for (const holding of serialized.holdings) {
    const quoteCurrency = priceMap[holding.symbol]?.currency || holding.currency || "USD";
    if (quoteCurrency === serialized.currency) continue;
    const key = `${quoteCurrency}_${serialized.currency}`;
    if (ratesMap[key] !== undefined) continue;
    const rate = resolveRate(allRatesMap, quoteCurrency, serialized.currency);
    if (rate !== undefined) {
      ratesMap[key] = rate;
      continue;
    }
    ratesMap[key] = 1;
    if (!warnedPairs.has(key)) {
      warnedPairs.add(key);
      log.warn("rates.unresolved", { from: quoteCurrency, to: serialized.currency });
    }
  }

  return (
    <NextIntlClientProvider messages={pickMessages(messages, CLIENT_NAMESPACES)}>
      <DocumentTitle title={serialized.name} />
      <div className="md:flex md:gap-6 md:items-start">
        <AccountsNavPanel accounts={allAccounts} currentId={id} />
        <div className="@container/account flex-1 min-w-0 space-y-6">
          <AccountDetail
            account={serialized}
            priceMap={priceMap}
            ratesMap={ratesMap}
            tradeRates={ratesInto(allRatesMap, [serialized.currency])}
            debtShare={debtShare}
            holdingCosts={holdingCosts}
            isDemo={session.user.isDemo}
          />
        </div>
      </div>
    </NextIntlClientProvider>
  );
}

export default function AccountDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <AccountDetailContent params={params} />;
}
