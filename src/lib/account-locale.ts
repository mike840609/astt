import "server-only";
import { cookies, headers } from "next/headers";
import { DEFAULT_LOCALE, detectLocaleFromAcceptLanguage, type Locale } from "@/i18n/config";
import {
  asLocale,
  LOCALE_AUTO_COOKIE,
  LOCALE_COOKIE,
  LOCALE_COOKIE_OPTIONS,
} from "@/i18n/locale-cookie";
import { log } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

/**
 * The visitor's own language, for a new account and the public demo: the one chosen
 * on this device, else the browser's. A cookie with the marker is skipped, because
 * it can be the language of an account that signed in here before.
 */
export async function getRequestLocale(): Promise<Locale> {
  try {
    const cookieStore = await cookies();
    const chosen = cookieStore.get(LOCALE_AUTO_COOKIE)
      ? null
      : asLocale(cookieStore.get(LOCALE_COOKIE)?.value);
    return chosen ?? detectLocaleFromAcceptLanguage((await headers()).get("accept-language") ?? "");
  } catch {
    // Not inside a request.
    return DEFAULT_LOCALE;
  }
}

/** Shows a language nobody chose on this device; the next sign-in may replace it. */
export function setFollowedLocale(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
  locale: Locale,
): void {
  cookieStore.set(LOCALE_COOKIE, locale, LOCALE_COOKIE_OPTIONS);
  cookieStore.set(LOCALE_AUTO_COOKIE, "1", LOCALE_COOKIE_OPTIONS);
}

/**
 * On sign-in, shows the app in the account's saved language unless a language was
 * chosen on this device. This is the only place that reads it from the database;
 * every page uses the cookie. A failure must not block the sign-in.
 */
export async function followAccountLocale(userId: string): Promise<void> {
  try {
    const cookieStore = await cookies();
    const current = asLocale(cookieStore.get(LOCALE_COOKIE)?.value);
    if (current && !cookieStore.has(LOCALE_AUTO_COOKIE)) return;

    const setting = await prisma.setting.findUnique({
      where: { userId },
      select: { locale: true },
    });
    const saved = asLocale(setting?.locale);
    // Accounts used to be created with en-US whatever their language was, so a
    // saved en-US cannot be told from that old default. Use the browser's language
    // for it: English only where the browser asks for English as well.
    const locale = saved && saved !== DEFAULT_LOCALE ? saved : await getRequestLocale();
    setFollowedLocale(cookieStore, locale);
  } catch (error) {
    log.error("auth.locale.failed", { errorType: error instanceof Error ? error.name : "unknown" });
  }
}
