-- Imports of backups without snapshot createdAt and pre-fix demo seeds stamped
-- every snapshot with the import time, which moved the analysis contribution
-- floor (#509) to "now" and booked earlier deposits as market gains (#841).
-- createSnapshot always writes date = Taiwan day of its createdAt, so a real
-- row's createdAt lies within [date - 8h, date + 16h); anything 2+ days later
-- is such an artifact. Reset it to the daily cron's write time for that day.
UPDATE "NetWorthSnapshot"
SET "createdAt" = "date" - INTERVAL '150 minutes'
WHERE "createdAt" > "date" + INTERVAL '2 days';
