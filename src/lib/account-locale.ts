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

/** The language this request is shown in, for the settings of a new account. */
export async function getRequestLocale(): Promise<Locale> {
  try {
    return (
      asLocale((await cookies()).get(LOCALE_COOKIE)?.value) ??
      detectLocaleFromAcceptLanguage((await headers()).get("accept-language") ?? "")
    );
  } catch {
    // Not inside a request.
    return DEFAULT_LOCALE;
  }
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
    if (!saved) return;
    // Accounts used to be created with en-US whatever their language was, so a
    // saved en-US cannot be told from that old default. Do not switch somebody
    // from Chinese to English because of it.
    if (saved === DEFAULT_LOCALE && (await getRequestLocale()) !== DEFAULT_LOCALE) return;

    cookieStore.set(LOCALE_COOKIE, saved, LOCALE_COOKIE_OPTIONS);
    cookieStore.set(LOCALE_AUTO_COOKIE, "1", LOCALE_COOKIE_OPTIONS);
  } catch (error) {
    log.error("auth.locale.failed", { errorType: error instanceof Error ? error.name : "unknown" });
  }
}
