"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCurrency } from "@/lib/currencies";
import { Pencil, Trash2, Target, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import type { GoalWithProgress, SerializedAccount, SerializedGoal } from "@/lib/types";
import { GoalFormDialog } from "./goal-form-dialog";

const HIDDEN = "***";

interface GoalCardProps {
  data: GoalWithProgress;
  baseCurrency: string;
  accounts: SerializedAccount[];
  defaultCurrency: string;
}

function formatProjectedDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short" }).format(new Date(iso));
}

// Target dates are calendar days stored at UTC midnight: count whole days from the viewer's local today.
export function daysFromNow(iso: string): number {
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.parse(iso.slice(0, 10)) - today) / 86_400_000);
}

export function GoalCard({ data, baseCurrency, accounts, defaultCurrency }: GoalCardProps) {
  const {
    goal,
    currentAmount,
    targetAmountInBase,
    progressPercent,
    projectedDateLinear,
    projectedDateCAGR,
    projectionBlocker,
    isCompleted,
  } = data;
  const t = useTranslations("goals");
  const tCategories = useTranslations("categories");
  const locale = useLocale();
  const router = useRouter();
  const { privacyMode } = usePrivacyMode();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const progressClamped = Math.max(0, Math.min(100, progressPercent));

  const scopeLabel = t(`scope.${goal.scope}`);
  const scopeDetail =
    goal.scope === "CATEGORY"
      ? goal.scopeRefId
        ? tCategories(goal.scopeRefId as Parameters<typeof tCategories>[0])
        : ""
      : goal.scope === "ACCOUNT"
        ? (accounts.find((a) => a.id === goal.scopeRefId)?.name ?? "")
        : "";

  const targetDateDays = goal.targetDate ? daysFromNow(goal.targetDate) : null;

  async function handleDeleteConfirm() {
    setDeleting(true);
    setConfirmOpen(false);
    try {
      const res = await fetch(`/api/goals/${goal.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed");
      toast.success(t("toast.deleted"));
      router.refresh();
    } catch {
      toast.error(t("toast.failed"));
      setDeleting(false);
    }
  }

  const linearLabel = formatProjectedDate(projectedDateLinear, locale);
  const cagrLabel = formatProjectedDate(projectedDateCAGR, locale);

  return (
    <>
      <Card
        id={`goal-${goal.id}`}
        tabIndex={-1}
        className="row-card focus:ring-2 focus:ring-ring classic:border classic:border-border/50 classic:card-gradient classic:shadow-sm classic:hover:shadow-lg transition-all motion-normal classic:overflow-hidden"
      >
        <CardContent className="space-y-4 classic:p-5">
          {/* Header row */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`hidden classic:flex h-9 w-9 rounded-full items-center justify-center shrink-0 ${isCompleted ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}
              >
                {isCompleted ? (
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Target className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <p className="font-semibold leading-snug truncate">{goal.name}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {scopeLabel}
                  {scopeDetail && ` · ${scopeDetail}`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                variant="ghost"
                size="sm"
                className="h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 p-0 text-muted-foreground hover:text-foreground"
                aria-label={t("aria.editGoal", { name: goal.name })}
                onClick={() => setEditOpen(true)}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 p-0 text-muted-foreground hover:text-destructive"
                aria-label={t("aria.deleteGoal", { name: goal.name })}
                onClick={() => setConfirmOpen(true)}
                disabled={deleting}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {/* Progress bar */}
          <div className="space-y-1.5">
            <div className="flex justify-between items-baseline text-xs text-muted-foreground">
              <span>{privacyMode ? HIDDEN : formatCurrency(currentAmount, baseCurrency)}</span>
              <span className="font-medium text-foreground">{progressClamped.toFixed(1)}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={progressClamped}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={goal.name}
              className="h-1.5 w-full bg-muted overflow-hidden classic:h-2.5 classic:rounded-full classic:bg-muted/60"
            >
              <div
                className={`h-full classic:rounded-full transition-all motion-normal ${isCompleted ? "bg-primary" : "bg-primary classic:bg-primary/80"}`}
                style={{ width: `${progressClamped}%` }}
              />
            </div>
            <div className="flex justify-between items-baseline text-xs">
              <span className="text-muted-foreground">
                {t("ofTarget", {
                  target: privacyMode ? HIDDEN : formatCurrency(targetAmountInBase, baseCurrency),
                })}
              </span>
              {goal.targetCurrency !== baseCurrency && (
                <span className="text-muted-foreground/70">
                  {privacyMode ? HIDDEN : formatCurrency(goal.targetAmount, goal.targetCurrency)}
                </span>
              )}
            </div>
          </div>

          {/* Metadata row */}
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            {isCompleted && (
              <Badge variant="outline" className="text-primary border-primary/30 bg-primary/5">
                {t("completed")}
              </Badge>
            )}
            {goal.targetDate && targetDateDays !== null && (
              <span suppressHydrationWarning>
                {targetDateDays >= 0
                  ? t("dueIn", {
                      days: targetDateDays,
                      date: new Intl.DateTimeFormat(locale, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                        timeZone: "UTC",
                      }).format(new Date(goal.targetDate)),
                    })
                  : t("overdue", {
                      date: new Intl.DateTimeFormat(locale, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                        timeZone: "UTC",
                      }).format(new Date(goal.targetDate)),
                    })}
              </span>
            )}
            {!isCompleted && linearLabel && (
              <span>{t("projectedLinear", { date: linearLabel })}</span>
            )}
            {!isCompleted && cagrLabel && cagrLabel !== linearLabel && (
              <span>{t("projectedCAGR", { date: cagrLabel })}</span>
            )}
            {projectionBlocker && (
              <span>
                {t(
                  projectionBlocker === "SHORT_HISTORY"
                    ? "projectionNeedsHistory"
                    : "projectionNoPace",
                )}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <GoalFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        editGoal={goal as SerializedGoal}
        accounts={accounts}
        defaultCurrency={defaultCurrency}
      />

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("confirmDelete")}</DialogTitle>
            <DialogDescription>{t("deleteConfirmDescription")}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={deleting}>
              {t("form.cancel")}
            </Button>
            <Button variant="destructive" onClick={handleDeleteConfirm} disabled={deleting}>
              {t("deleteButton")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
