-- Previous session's close (24 hours ago for crypto), for the daily change of a
-- holding. NULL until the next price refresh, or when the provider has none.
ALTER TABLE "PriceCache" ADD COLUMN "previousClose" DECIMAL(28,8);
