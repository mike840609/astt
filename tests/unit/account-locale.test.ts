import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  acceptLanguage: "en-US",
  outsideRequest: false,
  settingFindUnique: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => {
    if (h.outsideRequest) throw new Error("outside a request");
    return {
      get: (name: string) => (h.jar.has(name) ? { value: h.jar.get(name) } : undefined),
      has: (name: string) => h.jar.has(name),
      set: (name: string, value: string) => h.jar.set(name, value),
    };
  },
  headers: async () => new Headers({ "accept-language": h.acceptLanguage }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { setting: { findUnique: h.settingFindUnique } } }));
vi.mock("@/lib/logger", () => ({ log: { error: vi.fn() } }));

import { NextResponse } from "next/server";
import { followAccountLocale, getRequestLocale } from "@/lib/account-locale";
import { setChosenLocale } from "@/i18n/locale-cookie";

const saved = (locale: string | null) =>
  h.settingFindUnique.mockResolvedValue(locale ? { locale } : null);
const device = (cookies: Record<string, string>, acceptLanguage = "en-US") => {
  h.jar = new Map(Object.entries(cookies));
  h.acceptLanguage = acceptLanguage;
};

describe("followAccountLocale", () => {
  beforeEach(() => {
    h.settingFindUnique.mockReset();
    h.outsideRequest = false;
    device({});
  });

  it("applies the saved language on a device that has no language yet", async () => {
    saved("zh-TW");
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("zh-TW");
  });

  it("replaces a language that was only detected from the browser", async () => {
    device({ NEXT_LOCALE: "en-US", NEXT_LOCALE_AUTO: "1" });
    saved("zh-TW");
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("zh-TW");
    // Still not a choice made on this device: the next sign-in may follow again.
    expect(h.jar.get("NEXT_LOCALE_AUTO")).toBe("1");
  });

  it("keeps a language that was chosen on this device", async () => {
    device({ NEXT_LOCALE: "en-US" });
    saved("zh-TW");
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("en-US");
    // No need to ask the database either.
    expect(h.settingFindUnique).not.toHaveBeenCalled();
  });

  it("keeps the browser language for a user without settings", async () => {
    device({ NEXT_LOCALE: "zh-CN", NEXT_LOCALE_AUTO: "1" }, "zh-CN");
    saved(null);
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("zh-CN");
  });

  it("does not take the old default for a choice of English", async () => {
    // Accounts used to be created with en-US whatever language they used.
    device({ NEXT_LOCALE: "zh-TW", NEXT_LOCALE_AUTO: "1" }, "zh-TW");
    saved("en-US");
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("zh-TW");
  });

  it("does not take the language of the previous account for the browser's", async () => {
    saved("zh-TW");
    await followAccountLocale("a");
    expect(h.jar.get("NEXT_LOCALE")).toBe("zh-TW");
    saved("en-US");
    await followAccountLocale("b");
    expect(h.jar.get("NEXT_LOCALE")).toBe("en-US");
  });

  it("follows a language that was changed on another device", async () => {
    // The laptop followed zh-TW earlier; then the account was set to English on the phone.
    device({ NEXT_LOCALE: "zh-TW", NEXT_LOCALE_AUTO: "1" }, "en-US");
    saved("en-US");
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("en-US");
    saved("zh-CN");
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("zh-CN");
  });

  it.each(["en-US", null])(
    "goes back to the browser language when the next account has %s",
    async (locale) => {
      // zh-CN came from another account; this browser asks for zh-TW.
      device({ NEXT_LOCALE: "zh-CN", NEXT_LOCALE_AUTO: "1" }, "zh-TW");
      saved(locale);
      await followAccountLocale("b");
      expect(h.jar.get("NEXT_LOCALE")).toBe("zh-TW");
      expect(h.jar.get("NEXT_LOCALE_AUTO")).toBe("1");
    },
  );

  it("ignores an unsupported stored language", async () => {
    device({ NEXT_LOCALE: "zh-TW", NEXT_LOCALE_AUTO: "1" }, "zh-TW");
    saved("fr-FR");
    await followAccountLocale("u1");
    expect(h.jar.get("NEXT_LOCALE")).toBe("zh-TW");
  });

  it("never blocks the sign-in", async () => {
    h.settingFindUnique.mockRejectedValue(new Error("database asleep"));
    await expect(followAccountLocale("u1")).resolves.toBeUndefined();
    h.outsideRequest = true;
    await expect(followAccountLocale("u1")).resolves.toBeUndefined();
  });
});

describe("getRequestLocale", () => {
  it("prefers a chosen language, then the browser, then the default", async () => {
    h.outsideRequest = false;
    device({ NEXT_LOCALE: "zh-CN" }, "zh-TW");
    expect(await getRequestLocale()).toBe("zh-CN");
    device({}, "zh-TW");
    expect(await getRequestLocale()).toBe("zh-TW");
    // Copied from an account that signed in here before.
    device({ NEXT_LOCALE: "zh-CN", NEXT_LOCALE_AUTO: "1" }, "zh-TW");
    expect(await getRequestLocale()).toBe("zh-TW");
    h.outsideRequest = true;
    expect(await getRequestLocale()).toBe("en-US");
  });
});

describe("setChosenLocale", () => {
  it("stores the choice and drops the detected marker", () => {
    const response = NextResponse.json({});
    setChosenLocale(response, "zh-TW");
    expect(response.cookies.get("NEXT_LOCALE")?.value).toBe("zh-TW");
    expect(response.cookies.get("NEXT_LOCALE_AUTO")).toMatchObject({ value: "", maxAge: 0 });
  });
});
