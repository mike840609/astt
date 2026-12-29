# Architecture

astt is a Next.js App Router application backed by PostgreSQL through Prisma. Server Components read through service modules, Route Handlers and Server Actions perform mutations, and cache tags invalidate affected views.

The current application stack is Next.js 16, React 19, Prisma 7, PostgreSQL, Tailwind CSS 4, and NextAuth.js 5.

## Major boundaries

- `src/app/` — routes, layouts, Server Components, and API handlers
- `src/components/` — interactive UI and shared presentation
- `src/lib/services/` — database-backed domain operations
- `src/lib/types.ts` — serialization between Prisma models and Client Components
- `prisma/schema.prisma` — persistent data model
- `prisma/migrations/` — ordered production schema history

## Client persistence

App-owned `localStorage` and `sessionStorage` keys use
`asset-tracker:v<version>:<name>`. The current version is `v1`, and
`src/lib/client-storage.ts` is the registry for every key and its legacy alias.

Readers accept only values recognized by the current consumer. When no current key exists, a
recognized legacy value is copied to the `v1` key and the legacy key is removed. Invalid current or
legacy values and keys from unknown versions are ignored so the consumer's normal default applies.
Storage access and migration failures are non-fatal; a failed copy leaves the legacy value intact.

Projection amounts are the only money figures kept there. Their keys include the user ID, and
`PurgeNavCache` removes them on `/login` and `/demo/expired`, together with cached pages. Projection
rates contain no amounts and stay on the device.

The sidebar cookie remains `asset-tracker:sidebar-collapsed` because it seeds server rendering and is
not Web Storage. The `theme` key is owned by `next-themes` and is outside the app-owned convention.

Authentication uses NextAuth.js with JWT sessions. Non-Vercel deployments may use a built-in single-owner password, Google OAuth, or both; Vercel production remains Google-only. `src/auth.config.ts` stays runtime-safe while `src/auth.ts` contains server-only adapter and credentials-provider configuration.

## Public Demo boundary

An anonymous public Demo workspace is a normal data-owning `User` with exactly one `DemoWorkspace` relation. The relation stores purpose-separated visitor/source hashes, the authoritative expiry, and quota counters. Cascading deletion of the temporary user removes every owned row; formal users have no `DemoWorkspace` relation, and formal sign-in replaces the Demo session without moving any data.

The signed JWT carries enough Demo state for the proxy to reject disabled or visibly expired sessions quickly. That claim is only a fast-path hint: every server render, action, and API authorization resolves the user against PostgreSQL and checks the authoritative `DemoWorkspace.expiresAt`. Missing, expired, foreign, or formal rows cannot be recovered by a client-supplied ID.

Creation and reset instantiate the checked-in offline sample into fresh IDs, then persist each model with bulk inserts in one transaction. Fallback prices and exchange rates are part of that fixture path, so creation/reset do not call external market providers. Demo cache invalidation is always scoped by user tag; global tags remain reserved for formal shared data.

Every formal cron phase anti-joins `User.demoWorkspace` (including price, exchange-rate, recurring, snapshot, goal, calendar, and watchlist work). The cron may delete expired Demo users in bounded batches, but it must never materialize rules or refresh market data for an active Demo.

## Database adapters

`src/lib/prisma.ts` selects the adapter from `DATABASE_URL`:

- Neon hosts use `@prisma/adapter-neon` with WebSocket support.
- Other PostgreSQL hosts use `@prisma/adapter-pg`.

## Lossless net-worth history

Net worth history must remain comparable when an account or preferred base currency changes.

### Snapshot creation

Each snapshot stores:

- The calculated total in the user's current base currency.
- A breakdown containing each account's original balance, original currency and type (asset or liability).

### History normalization

When history is displayed, the service:

1. Loads the user's current base currency.
2. Converts each original account balance using the latest available exchange-rate map.
3. Falls back to converting legacy snapshot totals when no lossless breakdown exists.

This preserves a continuous chart without discarding the source amounts that produced earlier snapshots.
Reconstructing signed totals also requires each account's type. The live account's type wins, so
correcting a type corrects the history too. Deleting an account writes its type onto its entries in
the same transaction, and the service uses that one afterwards. If an entry is malformed or has
neither, the service converts that snapshot's stored aggregates instead of guessing whether the
unclassified value was an asset or liability.

### Reading large histories

The dashboard shares one history read between the trend and period changes. Its goal card needs
current progress only. The Goals page computes forecasts when a goal is eligible. Projections
read the last snapshot day in each calendar year, keeping every currency on that day. When
several snapshots share a date, the target currency wins, then the latest capture time. An
exact tie between foreign currencies uses the last currency code in database sort order.

Analysis builds both the net-worth series and the per-account history from the same daily
selection. A cache entry belongs to one user and base currency. Large entries are compressed
losslessly before storage. When even the compressed entry would exceed the Next.js data cache
limit of 2 MiB, a short-lived marker skips further cache writes. Requests still read the complete
history and compute the requested range without storing an entry tied to a single request.

### Money in and out versus market performance

The analysis treats every change the user enters as money in or out; market performance is the rest
(`resolveContributions` in `analysis-service.ts`).

- Deposits, withdrawals, and balance edits on bank, brokerage, crypto and debt accounts count with
  their own amount. A balance edit on a home, a vehicle or another asset is a revaluation and stays
  in market performance.
- A holding transaction whose cash moved counts as nothing: value only changed form. `cashDebit`
  holds that cash in the account's currency, negative for a sale. On an `EDIT` row, 0 marks a stock
  split.
- Some changes have no amount of their own: an account that appears, disappears or comes back, a
  holding entered without cash, and accounts that were deleted later. There the account's whole
  change between two consecutive snapshots counts, and replaces the cash rows entered in between.
- `UnpaidHoldingChange` stores the instant of every holding added, sold, resized or deleted without
  cash. It is written in the same transaction and never edited, because its transaction row can be
  deleted or dated back while the snapshots keep the day the value moved.
- An entry counts once a snapshot includes it.

## Market-data pipeline

Yahoo Finance is the primary price source for securities and crypto. CoinGecko is a crypto fallback. Prices and exchange rates are cached in PostgreSQL; read paths use cached data, while explicit refreshes and the daily snapshot job update it.

### Scheduled purchases

The snapshot job shares its cutoff time with quote and FX requests, retries and recurring
postings. It checks the budget between transactions. Remaining rules stay due for a retry.
The initial audit record preserves the previous snapshot cursor if pricing fails before the
user sweep starts.

Recurring investments read cached prices in one query. Rules with fresh quotes run first.
Missing and stale symbols are batched by provider. A successful quote write invalidates the
price cache even if the trade cannot proceed. Prices and quantities use the same eight decimal
places as the ledger. Catch-up purchases increment the holding by the sum of the stored lots,
and a price or share quantity that rounds to zero cannot trigger a debit.

### Expired options

Before it refreshes prices, the daily job sweeps option contracts whose expiration precedes the current business day. Settlement value is the contract's intrinsic value on its expiration day — `max(spot - strike, 0)` for a call, `max(strike - spot, 0)` for a put — computed from a live quote for the **underlying**, never from the option's own cached premium. The option's cached premium is not a safe source: the sweep runs before the price refresh, so it would read a quote left by the previous cron cycle and could credit cash for a contract that had already expired worthless. A contract that settles in the money is zeroed and recorded as a `SELL` carrying the per-share intrinsic value, plus a matching cash credit converted into the account's currency (stored as a negative `cashDebit`); one that settles at the money or out of the money is zeroed and recorded as a `SELL` with no unit price and no cash. Auto-exercise into the underlying shares is not modelled, because it would create share lots the user never confirmed.

Automatic settlement is gated on the expiration-day close being establishable: it applies only when the business day is exactly one day after the expiration, which is the first sweep after expiry and runs after that day's US close. When that gate fails (a missed cron cycle), or the underlying quote is unavailable, is denominated in a different currency than the option, or cannot be converted into the account's currency, the holding is left untouched — no zeroing, no transaction, no cash — and the skip is logged with its reason. The position stays visible so the user can close it manually.

## Caching and self-hosting

The application uses Next.js Cache Components and tag invalidation. A single Node.js or Docker instance works without extra configuration. Multiple replicas require a shared cache handler so invalidation and regenerated output remain consistent across instances.
