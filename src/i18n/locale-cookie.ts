import type { NextResponse } from "next/server";
import { SUPPORTED_LOCALES, type Locale } from "./config";

export const LOCALE_COOKIE = "NEXT_LOCALE";
/**
 * Set next to NEXT_LOCALE while nobody has chosen a language on this device: it
 * was detected from the browser, or copied from the account at sign-in. Without
 * this marker the cookie is an explicit choice, which sign-in never overrides.
 */
export const LOCALE_AUTO_COOKIE = "NEXT_LOCALE_AUTO";

export const LOCALE_COOKIE_OPTIONS = {
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
  sameSite: "lax",
} as const;

export function asLocale(value: string | undefined): Locale | null {
  return SUPPORTED_LOCALES.includes(value as Locale) ? (value as Locale) : null;
}

/** Stores a language somebody chose on this device. */
export function setChosenLocale(response: NextResponse, locale: string): void {
  response.cookies.set(LOCALE_COOKIE, locale, LOCALE_COOKIE_OPTIONS);
  response.cookies.set(LOCALE_AUTO_COOKIE, "", { path: "/", maxAge: 0 });
}
