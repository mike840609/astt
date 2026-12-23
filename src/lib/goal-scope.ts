import { ACCOUNT_CATEGORIES } from "@/lib/enums";

const DEBT_CATEGORIES: readonly string[] = ["CREDIT_CARD", "LOAN", "MORTGAGE"];

/** Categories a goal can track. OTHER can hold debts too; those count as negative. */
export const GOAL_CATEGORIES = ACCOUNT_CATEGORIES.filter((c) => !DEBT_CATEGORIES.includes(c));

export function isGoalCategory(category: string | null | undefined): boolean {
  return GOAL_CATEGORIES.some((c) => c === category);
}
