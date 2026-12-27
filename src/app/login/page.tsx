// S1: force-static is incompatible with nextConfig.cacheComponents (PPR mode).
// PPR prerendering the Suspense fallback shell is the correct tier here.
import { Suspense } from "react";
import { AuthError, CredentialsSignin } from "next-auth";
import { signIn, signOut } from "@/auth";
import { DemoLoginButton } from "@/components/demo/demo-login-button";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/layout/app-icon";
import {
  isGoogleAuthEnabled,
  isPreviewAuthEnabled,
  isPublicDemoEnabled,
  isSelfHostAuthEnabled,
  previewAuthRequiresPassword,
} from "@/lib/env";
import { getAuthContext } from "@/lib/auth-session";
import { getTranslations } from "next-intl/server";
import { REPO_URL } from "@/lib/repo";
import { GitHubMark } from "@/components/layout/github-mark";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PurgeNavCache } from "@/components/layout/purge-nav-cache";
import type { Metadata } from "next";

// Root title cleared; the localized <title> is rendered with the content.
export const metadata: Metadata = { title: null };

type LoginPageProps = {
  searchParams: Promise<{
    "stale-session"?: string | string[];
    from?: string | string[];
    error?: string | string[];
  }>;
};

// Auth.js throws AuthErrors for failed sign-ins. Uncaught they reach the global
// error boundary, so show an inline message on /login instead. Only a
// CredentialsSignin means the password was wrong (or throttled); anything else —
// e.g. CallbackRouteError when the database is down — gets a generic message so
// the owner isn't told to retype a correct password. Non-Auth errors (including
// Next's redirect signal on success) are rethrown.
// DeleteUnconfirmed comes from signing out (see signedOutPath), not from signing in.
const LOGIN_ERRORS = [
  "CredentialsSignin",
  "RateLimited",
  "SignInFailed",
  "DeleteUnconfirmed",
] as const;
type LoginError = (typeof LOGIN_ERRORS)[number];

async function credentialsSignIn(provider: string, password: string) {
  try {
    await signIn(provider, { password, redirectTo: "/" });
  } catch (error) {
    if (error instanceof AuthError) {
      const code: LoginError =
        error instanceof CredentialsSignin
          ? error.code === "rate_limited"
            ? "RateLimited"
            : "CredentialsSignin"
          : "SignInFailed";
      redirect(`/login?error=${code}`);
    }
    throw error;
  }
}

async function exitDemoOriginBeforeFormalSignIn(): Promise<boolean> {
  const authContext = await getAuthContext();
  const isDemoOrigin =
    authContext.status === "demo-expired" ||
    authContext.status === "demo-disabled" ||
    (authContext.status === "missing" && authContext.sessionKind === "demo") ||
    (authContext.status === "active" && authContext.principal.kind === "demo");
  if (!isDemoOrigin) return false;

  await signOut({ redirectTo: "/login" });
  return true;
}

async function LoginContent({ error }: { error?: LoginError }) {
  const t = await getTranslations("login");
  const tNav = await getTranslations("nav");

  return (
    <>
      <title>{`${t("selfHostButton")} · astt`}</title>
      <main className="flex min-h-screen w-full items-center justify-center bg-background">
        <PurgeNavCache />
        <div className="mx-auto flex w-full max-w-sm flex-col gap-6 p-6">
          <div className="flex flex-col gap-3">
            <AppIcon gradientId="login-icon-g" className="size-12" />
            <h1 className="text-3xl font-bold tracking-tight text-foreground">{t("title")}</h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {t(
                error === "RateLimited"
                  ? "tooManyAttempts"
                  : error === "SignInFailed"
                    ? "signInFailed"
                    : error === "DeleteUnconfirmed"
                      ? "deleteUnconfirmed"
                      : "invalidPassword",
              )}
            </p>
          )}

          {isGoogleAuthEnabled && (
            <form
              action={async () => {
                "use server";
                if (await exitDemoOriginBeforeFormalSignIn()) return;
                await signIn("google", { redirectTo: "/" });
              }}
            >
              <Button
                className="w-full h-12 text-sm font-medium bg-background text-foreground hover:bg-secondary border border-input flex items-center justify-center gap-3"
                type="submit"
              >
                <svg
                  className="w-5 h-5 shrink-0"
                  viewBox="0 0 24 24"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    fill="#4285F4"
                  />
                  <path
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23s7.7-2.47 9.82-6.07l-3.66-2.84c-.87 2.6-3.3 4.53-6.16 4.53z"
                    fill="#34A853"
                  />
                  <path
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    fill="#EA4335"
                  />
                </svg>
                {t("googleButton")}
              </Button>
            </form>
          )}

          {isSelfHostAuthEnabled && (
            <>
              {isGoogleAuthEnabled && (
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-xs font-medium text-muted-foreground">{t("or")}</span>
                  <div className="h-px flex-1 bg-border" />
                </div>
              )}
              <form
                action={async (formData: FormData) => {
                  "use server";
                  if (await exitDemoOriginBeforeFormalSignIn()) return;
                  await credentialsSignIn("self-host", formData.get("password") as string);
                }}
              >
                <div className="flex flex-col gap-3">
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    placeholder={t("selfHostPasswordPlaceholder")}
                    aria-label={t("selfHostPasswordPlaceholder")}
                    required
                    className="h-12 w-full rounded-lg border border-input bg-transparent px-4 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
                  />
                  <Button type="submit" className="h-12 w-full text-sm font-medium">
                    {t("selfHostButton")}
                  </Button>
                </div>
              </form>
            </>
          )}

          {isPublicDemoEnabled ? <DemoLoginButton /> : null}

          {isPreviewAuthEnabled && (
            <>
              <div className="flex items-center gap-3 pt-2">
                <div className="flex-1 h-px bg-border" />
                <span className="text-xs text-muted-foreground font-medium">
                  {t("internalTestDivider")}
                </span>
                <div className="flex-1 h-px bg-border" />
              </div>

              <form
                action={async (formData: FormData) => {
                  "use server";
                  if (await exitDemoOriginBeforeFormalSignIn()) return;
                  await credentialsSignIn("credentials", formData.get("password") as string);
                }}
              >
                <div className="flex flex-col gap-3">
                  {previewAuthRequiresPassword && (
                    <input
                      name="password"
                      type="password"
                      placeholder={t("internalTestPasswordPlaceholder")}
                      aria-label={t("internalTestPasswordPlaceholder")}
                      required
                      className="h-12 w-full rounded-lg border border-input bg-transparent px-4 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
                    />
                  )}
                  <Button
                    type="submit"
                    variant="outline"
                    className="h-12 w-full text-sm font-medium"
                  >
                    {t("internalTestButton")}
                  </Button>
                </div>
              </form>
            </>
          )}

          <div className="text-xs text-muted-foreground">
            {t("footerBefore")}{" "}
            <Link
              href="/privacy"
              prefetch={false}
              className="underline hover:text-foreground transition-colors"
            >
              {t("footerLink")}
            </Link>
            .
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 flex w-fit items-center gap-1.5 hover:text-foreground transition-colors"
            >
              <GitHubMark className="h-3.5 w-3.5" />
              {tNav("sourceCode")}
            </a>
          </div>
        </div>
      </main>
    </>
  );
}

async function LoginGate({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const authContext = await getAuthContext();

  if (authContext.status === "active") {
    if (authContext.principal.kind === "formal" || params.from !== "demo") redirect("/");
  }

  const error = LOGIN_ERRORS.find((code) => code === params.error);
  return <LoginContent error={error} />;
}

export default function LoginPage({ searchParams }: LoginPageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen w-full items-center justify-center bg-background">
          <div className="flex w-full max-w-sm animate-pulse flex-col gap-6 p-6">
            <div className="size-12 rounded-xl bg-muted" />
            <div className="h-8 w-40 rounded bg-muted" />
            <div className="h-12 w-full rounded-lg bg-muted" />
          </div>
        </div>
      }
    >
      <LoginGate searchParams={searchParams} />
    </Suspense>
  );
}
