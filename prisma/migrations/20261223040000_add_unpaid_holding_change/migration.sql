-- The instants at which a user changed what an account holds without recording
-- cash. The analysis counts the account's change between the two snapshots
-- around such an instant as money in or out, not as market performance.
CREATE TABLE "UnpaidHoldingChange" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnpaidHoldingChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "UnpaidHoldingChange_accountId_createdAt_idx" ON "UnpaidHoldingChange"("accountId", "createdAt");

ALTER TABLE "UnpaidHoldingChange" ADD CONSTRAINT "UnpaidHoldingChange_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing entries have only their transaction row, so use its time. Generated
-- rows and expired options did move cash, although it was not recorded then.
-- Keep in step with unpaidChangesOfHolding, which does this for old backups.
WITH entries AS (
    SELECT h."accountId", t."createdAt" AS entered, h."createdAt" AS added
    FROM "HoldingTransaction" t
    JOIN "Holding" h ON h."id" = t."holdingId"
    WHERE t."cashDebit" IS NULL
      AND t."materializedAt" IS NULL
      AND t."recurringId" IS NULL
      AND NOT (
          t."type" = 'SELL'
          AND t."note" IS NOT DISTINCT FROM 'Expired'
          AND h."assetType" = 'OPTION'
      )
)
INSERT INTO "UnpaidHoldingChange" ("id", "accountId", "createdAt")
SELECT gen_random_uuid()::text, "accountId", changed
FROM (
    SELECT "accountId", entered AS changed FROM entries
    UNION
    -- A purchase dated back to its real day still arrived when it was added.
    SELECT "accountId", added FROM entries WHERE added > entered
) changes;
