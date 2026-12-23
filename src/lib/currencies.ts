import type { Locale } from "@/i18n/config";

export const CURRENCIES = [
  { code: "USD", name: "US Dollar", symbol: "$" },
  { code: "EUR", name: "Euro", symbol: "€" },
  { code: "GBP", name: "British Pound", symbol: "£" },
  { code: "JPY", name: "Japanese Yen", symbol: "¥" },
  { code: "CNY", name: "Chinese Yuan", symbol: "¥" },
  { code: "TWD", name: "New Taiwan Dollar", symbol: "NT$" },
  { code: "KRW", name: "South Korean Won", symbol: "₩" },
  { code: "CAD", name: "Canadian Dollar", symbol: "CA$" },
  { code: "AUD", name: "Australian Dollar", symbol: "A$" },
  { code: "CHF", name: "Swiss Franc", symbol: "CHF" },
  { code: "HKD", name: "Hong Kong Dollar", symbol: "HK$" },
  { code: "SGD", name: "Singapore Dollar", symbol: "S$" },
  { code: "SEK", name: "Swedish Krona", symbol: "kr" },
  { code: "NOK", name: "Norwegian Krone", symbol: "kr" },
  { code: "DKK", name: "Danish Krone", symbol: "kr" },
  { code: "NZD", name: "New Zealand Dollar", symbol: "NZ$" },
  { code: "INR", name: "Indian Rupee", symbol: "₹" },
  { code: "BRL", name: "Brazilian Real", symbol: "R$" },
  { code: "MXN", name: "Mexican Peso", symbol: "MX$" },
  { code: "THB", name: "Thai Baht", symbol: "฿" },
] as const;

export function getCurrencySymbol(code: string): string {
  const currency = CURRENCIES.find((c) => c.code === code);
  return currency?.symbol ?? code;
}

interface FormatCurrencyOptions {
  compact?: boolean;
  decimals?: number;
  minDecimals?: number;
  maxDecimals?: number;
  locale?: string;
}

/**
 * An amount from 10,000 up in three significant digits and the units of the
 * language: NT$2.07M, NT$207萬. The number replaces the digits of the en-US
 * format, because the Chinese formats name currencies differently from the rest
 * of the app ("$" for TWD, "US$" for USD).
 */
function formatCompactCurrency(amount: number, currencyCode: string, locale: string): string {
  const key = `compact:${locale}`;
  let formatter = numberFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      notation: "compact",
      maximumSignificantDigits: 3,
      // 1235萬 rather than 1230萬: it is no longer, and it does not look exact.
      maximumFractionDigits: 0,
      roundingPriority: "morePrecision",
    });
    numberFormatterCache.set(key, formatter);
  }
  return formatCurrency(Math.sign(amount), currencyCode).replace(
    "1",
    formatter.format(Math.abs(amount)),
  );
}

const currencyFormatterCache = new Map<string, Intl.NumberFormat>();
const numberFormatterCache = new Map<string, Intl.NumberFormat>();

export function formatCurrency(
  amount: number,
  currencyCode: string,
  compactOrOptions: boolean | FormatCurrencyOptions = false,
): string {
  const options: FormatCurrencyOptions =
    typeof compactOrOptions === "boolean" ? { compact: compactOrOptions } : compactOrOptions;

  if (options.compact && Math.abs(amount) >= 10000 && Number.isFinite(amount)) {
    return formatCompactCurrency(amount, currencyCode, options.locale || "en-US");
  }
  // A small compact amount stands next to shortened ones: same symbol as those.
  const locale = (!options.compact && options.locale) || "en-US";
  const minDecimals =
    options.minDecimals ?? (options.decimals !== undefined ? options.decimals : 0);
  const maxDecimals =
    options.maxDecimals ?? (options.decimals !== undefined ? options.decimals : 0);

  const cacheKey = `${locale}:${currencyCode}:${minDecimals}:${maxDecimals}`;

  try {
    let formatter = currencyFormatterCache.get(cacheKey);
    if (!formatter) {
      formatter = new Intl.NumberFormat(locale, {
        style: "currency",
        currency: currencyCode,
        minimumFractionDigits: minDecimals,
        maximumFractionDigits: maxDecimals,
      });
      currencyFormatterCache.set(cacheKey, formatter);
    }
    return formatter.format(amount);
  } catch {
    return `${currencyCode} ${minDecimals > 0 ? amount.toFixed(minDecimals) : Math.round(amount)}`;
  }
}

export function formatPrice(
  price: number | null | undefined,
  currencyCode: string,
  options?: { locale?: string; maxDecimals?: number },
): string {
  if (price === null || price === undefined) return "—";
  if (isNaN(price)) return "—";

  const absPrice = Math.abs(price);
  let minDecimals = 2;
  let maxDecimals = 2;

  if (absPrice === 0) {
    minDecimals = 2;
    maxDecimals = 2;
  } else if (absPrice < 0.01) {
    // Sub-cent crypto quotes (BTT, SHIB, PEPE) need all 8 decimals PriceCache
    // stores; 6 rounds a $0.0000004 price to "$0.00".
    minDecimals = 2;
    maxDecimals = options?.maxDecimals ?? 8;
  } else if (absPrice < 1) {
    minDecimals = 2;
    maxDecimals = options?.maxDecimals ?? 6;
  } else if (absPrice < 100) {
    minDecimals = 2;
    maxDecimals = options?.maxDecimals ?? 4;
  } else {
    minDecimals = 2;
    maxDecimals = options?.maxDecimals ?? 2;
  }

  return formatCurrency(price, currencyCode, {
    locale: options?.locale,
    minDecimals,
    maxDecimals,
  });
}

export function formatNumber(amount: number, decimals = 2, minDecimals = decimals): string {
  const cacheKey = `${minDecimals}-${decimals}`;
  let formatter = numberFormatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: minDecimals,
      maximumFractionDigits: decimals,
    });
    numberFormatterCache.set(cacheKey, formatter);
  }
  return formatter.format(amount);
}

/** A held or traded quantity as stored: up to 8 decimals, no padding zeros. */
export function formatQuantity(qty: number, assetType: string): string {
  // Cash rows of the transaction list have no asset type; money keeps its cents.
  if (!assetType) return formatNumber(qty);
  return formatNumber(qty, assetType === "OPTION" ? 0 : 8, 0);
}

/** Currency name in the app language, e.g. "日圓" for JPY in zh-TW. */
export function currencyName(code: string, locale: string): string {
  return new Intl.DisplayNames([locale], { type: "currency" }).of(code) ?? code;
}

export function getLocaleDefaultCurrency(locale: Locale): string {
  if (locale === "zh-TW") return "TWD";
  if (locale === "zh-CN") return "CNY";
  return "USD";
}
