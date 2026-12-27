"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { EyeIcon, EyeOffIcon, LogOutIcon, ShieldCheckIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { signOutAfterDeletes } from "@/lib/undo-delete";
import { Card, CardContent } from "@/components/ui/card";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { ProfileAvatar, profileName, type AvatarProfile } from "@/components/layout/profile-avatar";
import { useIsViewportReady } from "@/hooks/use-is-mobile";

export function SettingsProfile({
  profile,
  email,
}: {
  profile: AvatarProfile;
  email?: string | null;
}) {
  const t = useTranslations("settings");
  const { privacyMode } = usePrivacyMode();
  const ready = useIsViewportReady();
  const showIdentity = ready && !privacyMode && !profile.isDemo;
  const name = showIdentity ? profileName(profile.name) : "";
  return (
    <div className="flex min-h-10 items-center gap-3">
      <ProfileAvatar profile={profile} />
      <div className="min-w-0 text-sm">
        <p className="truncate font-medium">
          {profile.isDemo ? t("demo.temporarySessionTitle") : name || t("privacy.signedInSecurely")}
        </p>
        {showIdentity && email && <p className="truncate text-muted-foreground">{email}</p>}
      </div>
    </div>
  );
}

function RowIcon({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
      {children}
    </div>
  );
}

export function PrivacySecurity() {
  const t = useTranslations("settings");
  const { privacyMode, togglePrivacyMode } = usePrivacyMode();
  return (
    <section className="space-y-3 w-full">
      <h2 className="text-lg font-semibold text-foreground">{t("privacy.title")}</h2>
      <Card className="overflow-hidden p-0">
        <CardContent className="p-0">
          <div className="flex flex-col gap-3 border-b classic:bg-muted/20 px-(--inset) py-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex gap-3">
              <RowIcon>
                <ShieldCheckIcon className="size-4" aria-hidden="true" />
              </RowIcon>
              <div className="space-y-1">
                <p className="text-sm font-medium">{t("privacy.summaryTitle")}</p>
                <p className="max-w-[60ch] text-sm text-muted-foreground">
                  {t("privacy.summaryDescription")}
                </p>
              </div>
            </div>
            <Badge
              variant="secondary"
              className="self-start bg-primary/10 text-primary-ink dark:bg-primary/15"
            >
              {t("privacy.privateByDefault")}
            </Badge>
          </div>

          <div className="flex flex-col gap-4 border-b px-(--inset) py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3">
              <RowIcon>
                {privacyMode ? (
                  <EyeOffIcon className="size-4" aria-hidden="true" />
                ) : (
                  <EyeIcon className="size-4" aria-hidden="true" />
                )}
              </RowIcon>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{t("privacy.privacyMode")}</p>
                  <Badge
                    variant="secondary"
                    className={
                      privacyMode ? "bg-primary/10 text-primary-ink dark:bg-primary/15" : undefined
                    }
                  >
                    {privacyMode ? t("privacy.balancesHidden") : t("privacy.balancesVisible")}
                  </Badge>
                </div>
                <p className="max-w-[55ch] text-sm text-muted-foreground">
                  {t("privacy.privacyModeDescription")}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={togglePrivacyMode}
              aria-pressed={privacyMode}
              className="h-11 md:h-8 w-full sm:w-auto sm:min-w-[150px]"
            >
              {privacyMode ? t("privacy.showBalances") : t("privacy.hideBalances")}
            </Button>
          </div>

          <div className="flex gap-3 px-(--inset) py-4">
            <RowIcon>
              <ShieldCheckIcon className="size-4" aria-hidden="true" />
            </RowIcon>
            <div className="space-y-1">
              <p className="text-sm font-medium">{t("privacy.yourData")}</p>
              <p className="max-w-[60ch] text-sm text-muted-foreground">
                {t("privacy.yourDataDescription")}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function SignOutButton() {
  const t = useTranslations("settings");
  const tCommon = useTranslations("common");
  const { pending } = useFormStatus();
  return (
    <>
      <Button
        type="submit"
        variant="outline"
        disabled={pending}
        className="h-11 md:h-8 w-full sm:min-w-[150px]"
      >
        <LogOutIcon className="mr-2 size-4" aria-hidden="true" />
        {pending ? tCommon("signingOut") : t("signOut")}
      </Button>
      <span role="status" className="sr-only">
        {pending ? tCommon("signingOut") : null}
      </span>
    </>
  );
}

export function SessionActions({
  isDemo,
  signOutAction,
}: {
  isDemo: boolean;
  signOutAction: (deleteUnconfirmed: boolean) => Promise<void>;
}) {
  const t = useTranslations("settings");
  const tCommon = useTranslations("common");

  async function signOut() {
    try {
      await signOutAfterDeletes(signOutAction);
    } catch (error) {
      unstable_rethrow(error);
      toast.error(tCommon("signOutFailed"));
    }
  }

  return (
    <div className="border-t px-4 pt-6 lg:col-span-2">
      {isDemo ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-sm font-medium">{t("demo.temporarySessionTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("demo.temporarySessionDescription")}</p>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <form action={() => signOutAction(false)} className="flex-1">
              <Button type="submit" variant="outline" className="h-11 w-full md:h-8">
                {t("demo.exit")}
              </Button>
            </form>
            <Link
              href="/login?from=demo"
              className={cn(buttonVariants({ className: "h-11 flex-1 md:h-8" }))}
            >
              {t("demo.signIn")}
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">{t("signOutDesc")}</p>
          <form action={signOut} className="w-full sm:w-auto">
            <SignOutButton />
          </form>
        </div>
      )}
    </div>
  );
}
