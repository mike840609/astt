-- Imports of backups without snapshot createdAt and pre-fix demo seeds stamped
-- every snapshot with the import time, which moved the analysis contribution
-- floor (#509) to "now" and booked earlier deposits as market gains (#841).
-- createSnapshot always writes date = Taiwan day of its createdAt, so a real
-- row's createdAt lies within [date - 8h, date + 16h); anything 2+ days later
-- is such an artifact. Reset it to 06:00 Taipei of that day, just after the
-- daily cron writes it (snapshotCronInstant in src/lib/app-day.ts). Pin UTC so
-- the result does not depend on the session TimeZone.
UPDATE "NetWorthSnapshot"
SET "createdAt" = ("date"::timestamp AT TIME ZONE 'UTC') - INTERVAL '120 minutes'
WHERE "createdAt" > ("date"::timestamp AT TIME ZONE 'UTC') + INTERVAL '2 days';
